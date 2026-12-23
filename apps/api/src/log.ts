import { EventEmitter } from 'node:events';

import type { FastifyReply, FastifyRequest } from 'fastify';
import { pino, type DestinationStream, type Level, type Logger, type LogFn } from 'pino';

import { findPgError, isDbError, redactDbErrors } from './db/errors';

/**
 * JSON logs to stdout for api, worker and CLI (plan A6).
 *
 * Redaction: any key that names a secret or personal data is replaced with REDACTED, at any depth,
 * in log objects, child logger bindings and serialized errors. A key is sensitive when it
 *   - is `code` (verification codes), `lineId`, `line_id`, `lineUserId` or `bookerName`, or
 *   - is `payload` (submitted forms), `value` (blocked emails and phone numbers), `note` or
 *     `adminNote` (free text), or
 *   - starts with `contact` (contactName, contact_phone, ...), or
 *   - contains password, token, secret, cookie, authorization, hmac, email, phone, fullname,
 *     full_name, promptpay or paymentaccount (newPassword, resetToken, set-cookie, Authorization,
 *     codeHmac, contactEmail, phoneNumber, promptpayId, payment_account_number, ...).
 * Matching ignores case. Binary values (Buffer, typed arrays) are always redacted: they can hold
 * raw request bytes, as `rawPacket` of an HTTP parser error does (cookies and all).
 * Request bodies and headers are never logged: the request serializer only records method, path
 * (up to the first `?`, `#` or `;`: what follows can hold tokens and what people typed), host and
 * client address.
 *
 * Errors, wherever they appear in a log call, go through the error serializer. Database errors in
 * them (and in their cause chains) are first replaced by copies without row values or query
 * parameters (see `redactDbErrors` in db/errors.ts), so a constraint violation never writes an
 * email or phone number to the log.
 */
export const REDACTED = '[REDACTED]';

const SENSITIVE_PARTS = [
  'password',
  'token',
  'secret',
  'cookie',
  'authorization',
  'hmac',
  'email',
  'phone',
  'fullname',
  'full_name',
  'promptpay',
  'paymentaccount',
  'payment_account',
];
/** Matched whole: `pipelineId` contains `lineid`. */
const SENSITIVE_KEYS = new Set([
  'code',
  'lineid',
  'line_id',
  'lineuserid',
  'line_user_id',
  'bookername',
  'booker_name',
  'payload',
  'value',
  'note',
  'adminnote',
  'admin_note',
]);
/** Top-level keys whose class instances (Fastify's request and reply) have their own serializer. */
const SERIALIZED_KEYS = new Set(['req', 'res']);
const MAX_DEPTH = 10;

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    SENSITIVE_KEYS.has(lower) ||
    lower.startsWith('contact') ||
    SENSITIVE_PARTS.some((part) => lower.includes(part))
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isInstance(value: unknown): boolean {
  return (
    value !== null && typeof value === 'object' && !Array.isArray(value) && !isPlainObject(value)
  );
}

/** The part of a URL that is safe to log: query, fragment and path parameters can hold tokens. */
function cutUrl(url: string): string {
  return url.split(/[?#;]/, 1)[0] ?? '';
}

/** Sockets, streams, servers, pools, and wrappers of them such as Fastify's request and reply. */
function isMachinery(value: object): boolean {
  return value instanceof EventEmitter || ('raw' in value && value.raw instanceof EventEmitter);
}

/** Instances lead to whole object graphs (the database holds every table), so follow only two. */
function isDeepInstance(path: readonly object[]): boolean {
  return path.filter(isInstance).length >= 2;
}

/**
 * Returns a copy with sensitive keys replaced and errors serialized. `path` holds the objects this
 * value is inside of. Class instances are copied by their own fields; those with `toJSON` (Date)
 * by what it returns; sockets and the like are only named, since they hold raw headers.
 */
function scrub(value: unknown, path: readonly object[] = []): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return REDACTED;
  if (path.includes(value)) return '[Circular]';
  if (path.length >= MAX_DEPTH) return '[Truncated]';
  if (value instanceof Error) return serializeError(value, path);

  const inner = [...path, value];
  if (Array.isArray(value)) return value.map((item: unknown) => scrub(item, inner));
  if (value instanceof URL) return cutUrl(`${value.protocol}//${value.host}${value.pathname}`);
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    return scrub((value.toJSON as () => unknown)(), inner);
  }
  if (!isPlainObject(value) && (isMachinery(value) || isDeepInstance(path))) {
    return `[${value.constructor.name}]`;
  }

  const copy: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const serializedLater = path.length === 0 && SERIALIZED_KEYS.has(key) && isInstance(child);
    copy[key] = isSensitiveKey(key) ? REDACTED : serializedLater ? child : scrub(child, inner);
  }
  return copy;
}

function scrubObject(value: Record<string, unknown>): Record<string, unknown> {
  return scrub(value) as Record<string, unknown>;
}

/**
 * Type, message and stack from pino's serializer (causes included), then the error's own fields,
 * scrubbed. Its `code` is kept. Database errors are replaced by their log-safe copies first.
 */
function serializeError(error: Error, path: readonly object[]): unknown {
  const safe = redactDbErrors(error);
  // Only what pino needs, so it does not walk nested errors by itself, past the redaction.
  const { name, message, stack, cause } = safe;
  const described = { constructor: safe.constructor, name, message, stack, cause };
  const serialized = pino.stdSerializers.err(described);

  const copy: Record<string, unknown> = {
    type: serialized.type,
    message: serialized.message,
    stack: serialized.stack,
  };
  const inner = [...path, error];
  if (error instanceof AggregateError) copy.aggregateErrors = scrub(error.errors, inner);
  // Nested errors are made safe on their own, so take the fields of the original where possible:
  // `path` recognizes those, not copies.
  const fields = isDbError(error) ? safe : error;
  for (const [key, child] of Object.entries(fields)) {
    if (key in copy || (key === 'cause' && child instanceof Error)) continue;
    copy[key] =
      key === 'code' && typeof child === 'string'
        ? child
        : isSensitiveKey(key)
          ? REDACTED
          : scrub(child, inner);
  }

  // pino folds causes into message and stack text only, so name the database failure here.
  const pgError = findPgError(error);
  if (pgError) {
    const { code, constraint, table, column } = pgError;
    copy.db = { code, constraint, table, column };
  }
  return copy;
}

/** The formatter below runs first, so this normally gets an error that is already serialized. */
function serializeErr(value: unknown): unknown {
  return value instanceof Error ? serializeError(value, []) : value;
}

/** Replaces Fastify's own request serializer, which logs the whole URL. */
function serializeRequest(request: FastifyRequest): unknown {
  if (!isInstance(request)) return request;
  return {
    method: request.method,
    url: cutUrl(request.url),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket.remotePort,
  };
}

function serializeReply(reply: FastifyReply): unknown {
  return isInstance(reply) ? { statusCode: reply.statusCode } : reply;
}

export interface LoggerConfig {
  level: Level | 'silent';
  /** Defaults to stdout. Tests pass a stream to capture lines. */
  destination?: DestinationStream;
}

/**
 * When a call has no message, pino uses the error's own message as `msg`, before any serializer
 * runs (`log.error(err)`, `log.error({ err })`). Supply the log-safe message instead.
 */
function logSafeMessage(this: Logger, args: Parameters<LogFn>, method: LogFn): void {
  const [first, ...rest] = args as unknown[];
  if (rest.length === 0) {
    if (first instanceof Error) {
      method.apply(this, [{ err: first }, redactDbErrors(first).message]);
      return;
    }
    if (isPlainObject(first) && first.err instanceof Error && first.msg === undefined) {
      method.apply(this, [first, redactDbErrors(first.err).message]);
      return;
    }
  }
  method.apply(this, args);
}

export function createLogger({ level, destination }: LoggerConfig): Logger {
  const logger = pino(
    {
      level,
      timestamp: pino.stdTimeFunctions.isoTime,
      serializers: { err: serializeErr, req: serializeRequest, res: serializeReply },
      formatters: { log: scrubObject },
      hooks: { logMethod: logSafeMessage },
    },
    destination ?? pino.destination(1),
  );

  // pino skips formatters for child bindings, so scrub them here. Children are created with
  // Object.create(parent), so every descendant (Fastify's per-request loggers too) inherits this.
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called below with the right `this`
  const baseChild = logger.child;
  logger.child = function scrubbedChild(this: Logger, bindings, options) {
    return baseChild.call(this, scrubObject(bindings), options);
  } as Logger['child'];

  return logger;
}
