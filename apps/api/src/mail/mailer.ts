import { isPlainAddress } from '@tew-resident/shared/email';
import { createTransport } from 'nodemailer';

import type { Env } from '../config/env';
import { parseMailbox } from './address';
import type { MailContent } from './templates/layout';

export interface MailMessage extends MailContent {
  /** One plain address. */
  to: string;
}

export interface Mailer {
  /**
   * Sends one email; resolves once the server accepted it. Throws only MailError.
   * `timeoutMs` limits the whole exchange (default SEND_TIMEOUT_MS).
   */
  send(message: MailMessage, options?: { timeoutMs?: number }): Promise<void>;
}

/** Well below the lease of a delivery (dispatcher.ts), so two attempts never overlap. */
export const SEND_TIMEOUT_MS = 30_000;

/**
 * Why an email was not sent, in a form that is safe to store, log and show to an admin. The message
 * is built from fixed names and the status number, such as `SMTP EENVELOPE 550 (RCPT TO)`. The
 * original error is dropped on purpose, `cause` included: servers repeat the recipient in replies.
 */
export class MailError extends Error {
  /** The server may have accepted the email although this side saw a failure. */
  readonly maybeSent: boolean;

  constructor(message: string, { maybeSent }: { maybeSent: boolean }) {
    super(message);
    this.name = 'MailError';
    this.maybeSent = maybeSent;
  }
}

/** Failures that nodemailer reports only before the message itself was handed over. */
const NOT_SENT_CODES = new Set(['EDNS', 'ETLS', 'EAUTH', 'ENOAUTH', 'EENVELOPE']);

function toMailError(error: unknown): MailError {
  const { code, command, responseCode, syscall } = (error ?? {}) as Record<string, unknown>;
  // Constants of nodemailer; checked all the same, since this text is stored and logged.
  const name = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,30}$/.test(code) ? code : 'ERROR';
  const status = typeof responseCode === 'number' && responseCode >= 400 ? ` ${responseCode}` : '';
  const step =
    typeof command === 'string' && /^[A-Z][A-Z0-9 -]{1,20}$/.test(command) ? ` (${command})` : '';
  return new MailError(`SMTP ${name}${status}${step}`, {
    maybeSent: !(status !== '' || NOT_SENT_CODES.has(name) || syscall === 'connect'),
  });
}

/** One line: a line break in a header would start another header. */
function headerText(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
}

/**
 * The SMTP mailer of SMTP_URL, or null when it is not set (development without email).
 * A password is only ever sent over TLS.
 */
export function createMailer(env: Pick<Env, 'SMTP_URL' | 'MAIL_FROM'>): Mailer | null {
  if (!env.SMTP_URL) return null;
  const from = parseMailbox(env.MAIL_FROM ?? '');
  if (!from) throw new Error('MAIL_FROM must be set together with SMTP_URL');

  const url = new URL(env.SMTP_URL);
  const secure = url.protocol === 'smtps:';
  const hasLogin = url.username !== '';
  const transport = createTransport({
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : secure ? 465 : 587,
    secure,
    requireTLS: hasLogin && !secure,
    ...(hasLogin && {
      auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) },
    }),
    // Its log would contain addresses and codes.
    logger: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return {
    async send({ to, subject, text, html }, { timeoutMs = SEND_TIMEOUT_MS } = {}) {
      if (!isPlainAddress(to)) throw new MailError('invalid recipient', { maybeSent: false });
      try {
        await transport.sendMail({
          // Objects, not text: nodemailer parses text as a list of recipients.
          from,
          to: { name: '', address: to },
          subject: headerText(subject),
          text,
          html,
          // Keeps out-of-office replies away.
          headers: { 'Auto-Submitted': 'auto-generated' },
          // Closes the connection, so a slow send cannot finish after its retry.
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw toMailError(error);
      }
    },
  };
}
