import { eq, sql } from 'drizzle-orm';

import type { Database } from '../src/db/client';
import { emailVerifications, outboxEvents } from '../src/db/schema';
import { createLogger } from '../src/log';
import type { VerificationHandlers } from '../src/modules/verification/handlers';
import {
  createVerificationService,
  type VerificationService,
} from '../src/modules/verification/service';
import { codeIn, createTestNotifications, TEST_HMAC_KEY, tokenIn } from './mail-capture';

export const BOOKER_EMAIL = 'pii-sentinel@example.test';

let networks = 0;
/** An address no other call returns, so no limit per address counts two of them together. */
export const newIp = () => `2001:db8:${(networks += 1).toString(16)}::1`;

/** The verification service with a real dispatcher and captured emails. */
export function createTestVerification(
  db: Database,
  handlers: VerificationHandlers = {},
  { mailHourlyCap = 200 }: { mailHourlyCap?: number } = {},
) {
  const lines: string[] = [];
  const service: VerificationService = createVerificationService({
    db,
    hmacKey: TEST_HMAC_KEY,
    mailHourlyCap,
    handlers,
    log: createLogger({
      level: 'trace',
      destination: { write: (line: string) => void lines.push(line) },
    }),
  });
  const notifications = createTestNotifications(db);

  const request = (email = BOOKER_EMAIL, ip = newIp()) =>
    service.createRequest({ purpose: 'BOOKING', email, ip, payload: { name: 'ชื่อ-SENTINEL' } });

  /** Sends what is waiting; the code and link token of the last email to `email`. */
  async function readMail(email = BOOKER_EMAIL) {
    await notifications.runOnce();
    const message = notifications.mail.to(email).at(-1);
    return { code: codeIn(message), token: tokenIn(message) };
  }

  /** A request whose email has arrived. */
  async function requestAndRead(email = BOOKER_EMAIL) {
    const requested = await request(email);
    return { id: requested.verificationId, requested, ...(await readMail(email)) };
  }

  return { service, notifications, request, readMail, requestAndRead, logs: () => lines.join('') };
}

export async function verificationRow(db: Database, id: string) {
  const [row] = await db.select().from(emailVerifications).where(eq(emailVerifications.id, id));
  if (!row) throw new Error('no verification');
  return row;
}

/** As if the last request for a code had been made this long ago. */
export const ageLastRequest = (db: Database, id: string, seconds: number) =>
  db
    .update(outboxEvents)
    .set({ createdAt: sql`now() - make_interval(secs => ${seconds})` })
    .where(eq(outboxEvents.entityId, id));

/** A code that is not `code`. */
export const wrong = (code: string) => (code === '000000' ? '000001' : '000000');
