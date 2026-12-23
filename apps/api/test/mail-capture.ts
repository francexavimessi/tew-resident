import type { Database } from '../src/db/client';
import { createLogger } from '../src/log';
import { MailError, type MailMessage, type Mailer } from '../src/mail/mailer';
import { createDispatcher, type DispatchSummary } from '../src/modules/notifications/dispatcher';
import { createChannels, type ChannelsOptions } from '../src/notifications/channels/registry';

export const TEST_SITE_URL = 'https://dorm.example.test';
/** A made-up key for tests only. */
export const TEST_HMAC_KEY = 'test-only-hmac-key-0123456789-abcdefghij';

export interface MailCapture {
  readonly mailer: Mailer;
  /** Every email that was "sent", oldest first. */
  readonly messages: readonly MailMessage[];
  to(address: string): MailMessage[];
  /** From now on sending throws this (undefined: works again). Pass MailError or any error. */
  failWith(error: Error | undefined): void;
  /** Runs while a message is being sent, before it succeeds or fails. */
  onSend(hook: ((message: MailMessage) => void | Promise<void>) | undefined): void;
}

/** Collects emails in memory instead of sending them. */
export function createMailCapture(): MailCapture {
  const messages: MailMessage[] = [];
  let failure: Error | undefined;
  let hook: ((message: MailMessage) => void | Promise<void>) | undefined;
  return {
    messages,
    mailer: {
      async send(message) {
        await hook?.(message);
        if (failure) throw failure;
        messages.push(message);
      },
    },
    to: (address) => messages.filter((message) => message.to === address),
    failWith: (error) => {
      failure = error;
    },
    onSend: (next) => {
      hook = next;
    },
  };
}

/** The server refused the message, so nobody received it. */
export const refusedByServer = () =>
  new MailError('SMTP EENVELOPE 550 (RCPT TO)', { maybeSent: false });

/** The connection broke at a point where the server may have accepted the message. */
export const connectionLost = () => new MailError('SMTP ETIMEDOUT (CONN)', { maybeSent: true });

/** The 6-digit code of a verification email. */
export function codeIn(message: MailMessage | undefined): string {
  const code = /^รหัสยืนยัน (\d{6}) – /.exec(message?.subject ?? '')?.[1];
  if (!code) throw new Error('no verification code in this email');
  return code;
}

/** The secret after `#token=` or `#m=` in the text part. */
export function tokenIn(message: MailMessage | undefined): string {
  const token = /#(?:token|m)=([A-Za-z0-9_-]+)/.exec(message?.text ?? '')?.[1];
  if (!token) throw new Error('no link with a token in this email');
  return token;
}

export interface TestNotifications {
  readonly mail: MailCapture;
  /** Everything logged so far, as JSON lines. */
  readonly logs: () => string;
  /** Sends what is due now. */
  readonly runOnce: () => Promise<DispatchSummary>;
}

/** A dispatcher with the real channels, the test database and captured emails. */
export function createTestNotifications(
  db: Database,
  options: Partial<ChannelsOptions> = {},
): TestNotifications {
  const mail = createMailCapture();
  const lines: string[] = [];
  const log = createLogger({
    level: 'trace',
    destination: { write: (line: string) => void lines.push(line) },
  });
  const channels = createChannels({
    db,
    mailer: mail.mailer,
    siteUrl: TEST_SITE_URL,
    hmacKey: TEST_HMAC_KEY,
    ...options,
  });
  const dispatcher = createDispatcher({ db, channels, log });
  return { mail, logs: () => lines.join(''), runOnce: () => dispatcher.runOnce() };
}
