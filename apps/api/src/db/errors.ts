import { DrizzleQueryError } from 'drizzle-orm';
import pg from 'pg';

/** SQLSTATE codes the app handles. https://www.postgresql.org/docs/17/errcodes-appendix.html */
export const PG_ERROR = {
  NOT_NULL_VIOLATION: '23502',
  FOREIGN_KEY_VIOLATION: '23503',
  UNIQUE_VIOLATION: '23505',
  CHECK_VIOLATION: '23514',
  SERIALIZATION_FAILURE: '40001',
  DEADLOCK_DETECTED: '40P01',
  LOCK_NOT_AVAILABLE: '55P03',
} as const;

export type PgErrorCode = (typeof PG_ERROR)[keyof typeof PG_ERROR];

const MAX_CAUSE_DEPTH = 10;

/**
 * The Postgres error behind `error`: the error itself or the first one in its `cause` chain
 * (Drizzle wraps driver errors in DrizzleQueryError).
 */
export function findPgError(error: unknown): pg.DatabaseError | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
    if (current instanceof pg.DatabaseError) return current;
    current = current.cause;
  }
  return undefined;
}

/**
 * True when `error` comes from Postgres with this SQLSTATE and, if given, this constraint name.
 * Use it to turn a constraint violation into a DomainError, for example
 * `isPgError(e, PG_ERROR.UNIQUE_VIOLATION, 'rooms_number_active_uq')` → DUPLICATE_ROOM_NUMBER.
 */
export function isPgError(error: unknown, code: PgErrorCode, constraint?: string): boolean {
  const pgError = findPgError(error);
  return (
    pgError !== undefined &&
    pgError.code === code &&
    (constraint === undefined || pgError.constraint === constraint)
  );
}

// ---------------------------------------------------------------------------------------------
// Log-safe copies of database errors
// ---------------------------------------------------------------------------------------------

/** Fields of a Postgres error that name objects, never row values. Everything else is dropped. */
const PG_SAFE_FIELDS = [
  'code',
  'severity',
  'schema',
  'table',
  'column',
  'dataType',
  'constraint',
  'routine',
] as const;

/**
 * SQLSTATE classes whose messages name constraints, columns, types or connection problems but
 * never echo values. Messages of other classes are withheld: data exceptions (22) quote the input,
 * for example `invalid input syntax for type uuid: "..."`.
 */
const SAFE_MESSAGE_CLASSES = new Set([
  '08', // connection exception
  '0A', // feature not supported
  '23', // integrity constraint violation
  '25', // invalid transaction state
  '28', // invalid authorization
  '3D', // invalid catalog name
  '3F', // invalid schema name
  '40', // transaction rollback (serialization failure, deadlock)
  '42', // syntax error or access rule violation
  '53', // insufficient resources
  '54', // program limit exceeded
  '55', // object not in prerequisite state (lock not available)
  '57', // operator intervention (shutdown, query canceled)
  '58', // system error
]);

/**
 * The "at ..." lines of a stack, without its header. The header repeats the message, which can span
 * lines (DrizzleQueryError's "params: ..." line holds user text), so it is cut off first.
 */
export function stackFrames(source: Error): string[] {
  const stack = source.stack ?? '';
  const header = `${source.name}: ${source.message}`;
  const frames = stack.startsWith(header) ? stack.slice(header.length) : stack;
  return frames.split('\n').filter((line) => /^\s+at /.test(line));
}

/**
 * A copy of `source` with the same prototype (so loggers still report its class), only the listed
 * own fields, the given message and cause, and a stack rebuilt from that message and the original
 * frames, because the stack text repeats the original message.
 */
function copyError(
  source: Error,
  {
    message,
    fields,
    cause,
    replaced = {},
  }: {
    message: string;
    fields: readonly string[];
    cause: unknown;
    replaced?: Record<string, unknown>;
  },
): Error {
  const copy = Object.create(Object.getPrototypeOf(source) as object | null) as Error;
  const record = copy as unknown as Record<string, unknown>;
  const original = source as unknown as Record<string, unknown>;
  for (const field of fields) {
    if (field === 'cause') continue;
    const value = field in replaced ? replaced[field] : original[field];
    if (value !== undefined) record[field] = value;
  }
  const stack =
    message === source.message
      ? source.stack
      : [`${source.name}: ${message}`, ...stackFrames(source)].join('\n');
  const hidden = { writable: true, configurable: true, enumerable: false };
  Object.defineProperty(copy, 'name', { ...hidden, value: source.name });
  Object.defineProperty(copy, 'message', { ...hidden, value: message });
  Object.defineProperty(copy, 'stack', { ...hidden, value: stack });
  if (cause !== undefined) Object.defineProperty(copy, 'cause', { ...hidden, value: cause });
  return copy;
}

/** An error that itself holds row values or query parameters (not only its causes or fields). */
export function isDbError(error: unknown): boolean {
  return error instanceof pg.DatabaseError || error instanceof DrizzleQueryError;
}

/**
 * Returns `error` with every database error in it, or in its cause chain, replaced by a copy that
 * cannot carry personal data. Postgres puts row values in `detail` ("Key (lower(contact_email))=
 * (a@x.com) already exists.", "Failing row contains (...)"), `where`, `internalQuery` and, for
 * data exceptions, the message; Drizzle's DrizzleQueryError puts every query parameter in its
 * message, its stack and `params`. The copies keep what identifies the failure: SQLSTATE code,
 * constraint, table and column names, and the parameterized SQL text (in the message).
 * Errors without a database error in their chain are returned as they are.
 */
export function redactDbErrors(error: Error, depth = 0): Error {
  const cause = error.cause;
  const safeCause =
    cause instanceof Error && depth < MAX_CAUSE_DEPTH ? redactDbErrors(cause, depth + 1) : cause;

  if (error instanceof pg.DatabaseError) {
    const code = error.code ?? 'unknown';
    const message = SAFE_MESSAGE_CLASSES.has(code.slice(0, 2))
      ? error.message
      : `database error ${code} (message withheld: it can contain row values)`;
    return copyError(error, { message, fields: PG_SAFE_FIELDS, cause: safeCause });
  }

  if (error instanceof DrizzleQueryError) {
    return copyError(error, {
      message: `Failed query: ${error.query}`,
      fields: [],
      cause: safeCause,
    });
  }

  // Database errors can also hide in other fields, for example `{ original: dbError }`.
  const replaced: Record<string, unknown> = {};
  if (depth < MAX_CAUSE_DEPTH) {
    for (const [field, value] of Object.entries(error)) {
      if (field === 'cause' || !(value instanceof Error)) continue;
      const safe = redactDbErrors(value, depth + 1);
      if (safe !== value) replaced[field] = safe;
    }
  }

  if (safeCause === cause && Object.keys(replaced).length === 0) return error;
  return copyError(error, {
    message: error.message,
    fields: Object.keys(error),
    cause: safeCause,
    replaced,
  });
}
