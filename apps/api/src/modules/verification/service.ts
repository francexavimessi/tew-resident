import {
  VERIFICATION_CODE_MINUTES,
  VERIFICATION_LINK_HOURS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_SECONDS,
  VERIFICATION_RESENDS_PER_DAY,
  VERIFICATION_WRONG_CODES_PER_DAY,
} from '@tew-resident/shared/booking-rules';
import { maskEmail } from '@tew-resident/shared/email';
import type {
  Confirmation,
  VerificationRequested,
  VerificationStatus,
} from '@tew-resident/shared/schemas/verification';
import { and, eq, gt, type SQL, sql } from 'drizzle-orm';
import type { Logger } from 'pino';

import type { Database, Transaction } from '../../db/client';
import { emailVerifications, outboxEvents } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { createRateKeys, releaseRateEvents, takeRateLimits } from '../../security/rate-limit';
import {
  createToken,
  hashToken,
  hashVerificationCode,
  hmacHex,
  isToken,
  safeEqual,
} from '../../security/tokens';
import { hasNoItems } from '../booker/lookup';
import { type NewBookerSession, openBookerSession } from '../booker/session';
import { recordEvent } from '../notifications/outbox';
import {
  type HandlerResult,
  refused,
  type VerificationHandlers,
  type VerifiedRequest,
} from './handlers';
import { requestLimits, type Requester } from './limits';

/**
 * Requests that wait until their email address is proven (AC-46). The code and the link are made
 * by the email channel when it sends (channels/email-verification.ts), which also starts the
 * count of wrong codes again.
 *
 * Nobody may learn whether an email has bookings (R16). A lookup for an email without any makes a
 * decoy: a row that takes the same steps, queries and limits, but gets no email and has no right
 * code. When the owner of a real lookup confirms it, the row turns into a decoy, so whoever typed
 * the address sees no difference afterwards either.
 *
 * Wrong codes count per email over all requests, for a decoy too, so new requests are no way to go
 * on guessing. After too many of them only links work.
 */
export interface VerificationService {
  /** Check the captcha first. Throws RATE_LIMITED. */
  createRequest(request: NewRequest): Promise<VerificationRequested>;
  /**
   * Counts a request against all limits, the mail cap too, before work that costs a lot. Then call
   * `createRequest` with `isCounted`. Returns the counted events, for `countAttempt`. Throws
   * RATE_LIMITED.
   */
  countRequest(request: Requester): Promise<string[]>;
  /** Has a new code and link emailed. Throws NOT_FOUND, LINK_EXPIRED or RATE_LIMITED. */
  resend(id: string): Promise<VerificationRequested>;
  /** Throws NOT_FOUND, CODE_INVALID, CODE_LOCKED or CODE_EXPIRED. */
  confirmCode(id: string, code: string): Promise<Confirmed>;
  /** Throws NOT_FOUND or LINK_EXPIRED. */
  confirmLink(token: string): Promise<Confirmed>;
  status(id: string): Promise<VerificationStatus>;
}

export type NewRequest = {
  /** Normalized (shared/email.ts). */
  email: string;
  ip: string;
  /** `countRequest` has counted it. */
  isCounted?: boolean;
} & (
  | { purpose: 'LOOKUP' }
  | {
      purpose: 'BOOKING' | 'VISIT';
      /** The form, for the handler. */
      payload: Record<string, unknown>;
      depositSlipFileId?: string | null;
    }
);

export interface Confirmed {
  result: Confirmation;
  /** For the cookie (setBookerCookie): this is committed already. */
  session: NewBookerSession | null;
}

export interface VerificationServiceOptions {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
  /** MAIL_HOURLY_CAP */
  mailHourlyCap: number;
  handlers: VerificationHandlers;
  log: Pick<Logger, 'error'>;
}

const HOUR = 60;
const DAY = 24 * HOUR;

/**
 * An unconfirmed request that is due for deletion (AC-48): a day old, and the link of its last
 * email is over too. The sweep of T24 uses the same condition.
 */
export const isAbandoned: SQL<boolean> = sql<boolean>`(
  ${emailVerifications.consumedAt} IS NULL
  AND ${emailVerifications.createdAt} <= now() - make_interval(hours => ${VERIFICATION_LINK_HOURS})
  AND coalesce(${emailVerifications.linkExpiresAt} <= now(), true))`;

type Row = typeof emailVerifications.$inferSelect;

const codeExpired = () => new DomainError('CODE_EXPIRED', 'รหัสหมดอายุหรือถูกใช้แล้ว กรุณาขอรหัสใหม่');
const codeLocked = () =>
  new DomainError('CODE_LOCKED', `ใส่รหัสผิดครบ ${VERIFICATION_MAX_ATTEMPTS} ครั้ง กรุณาขอรหัสใหม่`);
const codeInvalid = (left: number) =>
  new DomainError('CODE_INVALID', `รหัสไม่ถูกต้อง ใส่ได้อีก ${left} ครั้ง`);
const onlyTheLink = () =>
  new DomainError(
    'CODE_LOCKED',
    'อีเมลนี้ใส่รหัสผิดหลายครั้งเกินไป กรุณากดลิงก์ในอีเมลฉบับล่าสุดของคำขอนี้แทนการใส่รหัส หรือลองใหม่ภายหลัง',
  );
const linkUnknown = () =>
  new DomainError('NOT_FOUND', 'ลิงก์ไม่ถูกต้อง หรือมีอีเมลฉบับใหม่กว่า กรุณาใช้ลิงก์ในอีเมลฉบับล่าสุด');
const linkExpired = () => new DomainError('LINK_EXPIRED', 'ลิงก์หมดอายุหรือถูกใช้แล้ว กรุณาเริ่มทำรายการใหม่');

/** The whole system has sent enough emails for now. */
class MailCapReached extends DomainError {
  constructor(retryAfter: number | undefined) {
    super('RATE_LIMITED', 'ระบบไม่ว่าง กรุณาลองใหม่', { retryAfter });
  }
}

/** What a status may say to whoever typed the email. The rest is about the contact. */
const PUBLIC_OUTCOMES = [
  'BOOKING_CREATED',
  'VISIT_CREATED',
  'ROOM_NOT_AVAILABLE',
  'SLOT_FULL',
] as const;

export function createVerificationService({
  db,
  hmacKey,
  mailHourlyCap,
  handlers,
  log,
}: VerificationServiceOptions): VerificationService {
  const keys = createRateKeys(hmacKey);

  /**
   * Runs a transaction that has one verification email sent, decoys included. The cap comes last:
   * everyone shares its lock, which is now held for two short statements and the commit only.
   */
  async function sending<T>(
    run: (tx: Transaction) => Promise<T>,
  ): Promise<{ result: T; capEvents: string[] }> {
    try {
      return await db.transaction(async (tx) => {
        const result = await run(tx);
        const capEvents = await takeRateLimits(tx, [
          {
            kind: 'CODE_SENT',
            key: hmacHex(hmacKey, 'rate:mail-cap', 'all'),
            max: mailHourlyCap,
            windowMinutes: HOUR,
          },
        ]).catch((error: unknown) => {
          if (!(error instanceof DomainError) || error.code !== 'RATE_LIMITED') throw error;
          throw new MailCapReached(error.retryAfter);
        });
        return { result, capEvents };
      });
    } catch (error) {
      if (error instanceof MailCapReached) {
        // The refusal stands, whether or not the admins can be told.
        await tellAdmins().catch((err: unknown) => {
          log.error({ err }, 'the mail cap was reached, and recording that failed');
        });
      }
      throw error;
    }
  }

  /** MAIL_CAP_REACHED, at most once an hour. In a transaction of its own: the request's is gone. */
  async function tellAdmins(): Promise<void> {
    await db.transaction(async (tx) => {
      // Whoever does not get the lock leaves it to the one who has it.
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended('mail-cap-event', 0)) AS locked`,
      );
      if (!rows[0]?.locked) return;
      const recent = await tx
        .select({ id: outboxEvents.id })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.entity, 'settings'),
            eq(outboxEvents.type, 'MAIL_CAP_REACHED'),
            gt(outboxEvents.createdAt, sql`now() - interval '1 hour'`),
          ),
        )
        .limit(1);
      if (recent.length > 0) return;
      await recordEvent(tx, { type: 'MAIL_CAP_REACHED', entity: 'settings', entityId: null });
    });
  }

  const requestEmail = (tx: Transaction, id: string) =>
    recordEvent(tx, {
      type: 'EMAIL_VERIFICATION_REQUESTED',
      entity: 'email_verification',
      entityId: id,
    });

  const requested = (id: string, email: string, at: Date): VerificationRequested => ({
    verificationId: id,
    maskedEmail: maskEmail(email),
    resendAvailableAt: new Date(at.getTime() + VERIFICATION_RESEND_SECONDS * 1000).toISOString(),
  });

  /** A code_hmac that no code has. */
  const unmatchable = (id: string) => hashVerificationCode(hmacKey, id, createToken().token);

  async function runHandler(tx: Transaction, row: Row, verifiedAt: Date): Promise<HandlerResult> {
    const handler = row.purpose === 'LOOKUP' ? undefined : handlers[row.purpose];
    if (!handler) throw new Error(`no handler for ${row.purpose}`);
    if (!row.payload) throw new Error('the request has no payload');
    const request: VerifiedRequest = {
      verificationId: row.id,
      email: row.email,
      payload: row.payload,
      depositSlipFileId: row.depositSlipFileId,
      requestedAt: row.createdAt,
      verifiedAt,
    };
    try {
      return await tx.transaction((work) => handler(work, request));
    } catch (error) {
      return refused(error);
    }
  }

  /** The email of this locked row is proven: do what it was for, and use it up. */
  async function complete(tx: Transaction, row: Row, now: Date): Promise<Confirmed> {
    const { id, email } = row;
    let result: Confirmation;
    if (row.purpose === 'LOOKUP') {
      result = { outcome: 'EMAIL_VERIFIED' };
      await tx
        .update(emailVerifications)
        .set({ isDecoy: true, codeHmac: unmatchable(id) })
        .where(eq(emailVerifications.id, id));
    } else {
      result = await runHandler(tx, row, now);
      await tx
        .update(emailVerifications)
        .set({
          verifiedAt: sql`now()`,
          consumedAt: sql`now()`,
          payload: null,
          depositSlipFileId: null,
          outcome: result.outcome,
        })
        .where(eq(emailVerifications.id, id));
    }
    const session =
      result.outcome === 'CONTACT_BLOCKED'
        ? null
        : await openBookerSession(tx, { scope: 'EMAIL', email });
    return { result, session };
  }

  /**
   * Counts one more wrong code of this email (`releaseRateEvents` if it was right), or returns null
   * when there were too many. Guesses with other requests of the same email wait until `tx` ends.
   */
  const countWrongCode = (tx: Transaction, email: string): Promise<string[] | null> =>
    takeRateLimits(tx, [
      {
        // The kind only names the window: with this key it is not counted with emails.
        kind: 'CODE_SENT',
        key: hmacHex(hmacKey, 'rate:wrong-code', email),
        max: VERIFICATION_WRONG_CODES_PER_DAY,
        windowMinutes: DAY,
      },
    ]).catch((error: unknown) => {
      if (error instanceof DomainError && error.code === 'RATE_LIMITED') return null;
      throw error;
    });

  /** The one matching row, locked: everything that uses or replaces a code takes turns. */
  async function lockRow(tx: Transaction, where: SQL) {
    const [found] = await tx
      .select({
        row: emailVerifications,
        now: sql`now()`.mapWith(emailVerifications.createdAt),
        // Without an email yet there is no code, but guesses get the answers of a decoy.
        codeIsOver: sql<boolean>`now() >= coalesce(${emailVerifications.codeExpiresAt},
          ${emailVerifications.createdAt} + make_interval(mins => ${VERIFICATION_CODE_MINUTES}))`,
        linkIsOver: sql<boolean>`coalesce(now() >= ${emailVerifications.linkExpiresAt}, true)`,
        isAbandoned,
      })
      .from(emailVerifications)
      .where(where)
      .for('update');
    return found;
  }

  return {
    async createRequest(request) {
      const { purpose, email, ip } = request;
      if (purpose !== 'LOOKUP' && !handlers[purpose]) throw new Error(`no handler for ${purpose}`);
      const store = async (tx: Transaction) => {
        const [row] = await tx
          .insert(emailVerifications)
          .values({
            purpose,
            email,
            ipHmac: keys.ip(ip),
            ...(purpose === 'LOOKUP'
              ? { isDecoy: hasNoItems(email) }
              : { payload: request.payload, depositSlipFileId: request.depositSlipFileId }),
          })
          .returning({ id: emailVerifications.id, createdAt: emailVerifications.createdAt });
        const { id, createdAt } = orNotFound(row);
        await requestEmail(tx, id);
        return requested(id, email, createdAt);
      };
      if (request.isCounted) return db.transaction(store);
      const { result } = await sending(async (tx) => {
        await takeRateLimits(tx, await requestLimits(tx, keys, request));
        return store(tx);
      });
      return result;
    },

    async countRequest(request) {
      const { result, capEvents } = await sending(async (tx) =>
        takeRateLimits(tx, await requestLimits(tx, keys, request)),
      );
      return [...result, ...capEvents];
    },

    async resend(id) {
      const { result } = await sending(async (tx) => {
        const {
          row,
          now,
          isAbandoned: isOver,
        } = orNotFound(await lockRow(tx, eq(emailVerifications.id, id)));
        if (row.consumedAt || isOver) {
          throw new DomainError('LINK_EXPIRED', 'คำขอนี้ยืนยันแล้วหรือหมดอายุ กรุณาเริ่มทำรายการใหม่');
        }

        // From the last request, not from `last_sent_at`: the email may be late, or not go out.
        const [last] = await tx
          .select({
            wait: sql<number | null>`ceil(${VERIFICATION_RESEND_SECONDS}::int
              - extract(epoch FROM now() - max(${outboxEvents.createdAt})))::int`,
          })
          .from(outboxEvents)
          .where(and(eq(outboxEvents.entity, 'email_verification'), eq(outboxEvents.entityId, id)));
        const wait = last?.wait ?? 0;
        if (wait > 0) {
          throw new DomainError('RATE_LIMITED', 'เพิ่งส่งรหัสไป กรุณารอสักครู่ก่อนขอรหัสใหม่', {
            retryAfter: Math.min(wait, VERIFICATION_RESEND_SECONDS),
          });
        }
        await takeRateLimits(tx, [
          {
            kind: 'CODE_SENT',
            key: hmacHex(hmacKey, 'rate:resend', row.email),
            max: VERIFICATION_RESENDS_PER_DAY,
            windowMinutes: DAY,
          },
        ]);
        await requestEmail(tx, id);
        return requested(id, row.email, now);
      });
      return result;
    },

    async confirmCode(id, code) {
      // Returned, not thrown: a wrong code must be counted, so its transaction has to commit.
      const confirmed = await db.transaction(async (tx) => {
        const { row, now, codeIsOver } = orNotFound(
          await lockRow(tx, eq(emailVerifications.id, id)),
        );
        if (row.consumedAt) return codeExpired();
        const counted = await countWrongCode(tx, row.email);
        if (counted === null) return onlyTheLink();
        const isLocked = row.failedAttempts >= VERIFICATION_MAX_ATTEMPTS;
        const isRight = safeEqual(hashVerificationCode(hmacKey, id, code), row.codeHmac ?? '');
        if (isLocked || codeIsOver || isRight) {
          await releaseRateEvents(tx, counted);
          if (isLocked) return codeLocked();
          return codeIsOver ? codeExpired() : complete(tx, row, now);
        }
        const failedAttempts = row.failedAttempts + 1;
        await tx
          .update(emailVerifications)
          .set({ failedAttempts })
          .where(eq(emailVerifications.id, id));
        const left = VERIFICATION_MAX_ATTEMPTS - failedAttempts;
        return left > 0 ? codeInvalid(left) : codeLocked();
      });
      if (confirmed instanceof DomainError) throw confirmed;
      return confirmed;
    },

    async confirmLink(token) {
      if (!isToken(token)) throw linkUnknown();
      return db.transaction(async (tx) => {
        const found = await lockRow(tx, eq(emailVerifications.linkTokenHash, hashToken(token)));
        if (!found) throw linkUnknown();
        const { row, now, linkIsOver } = found;
        // Nobody was ever sent the link of a decoy: this lookup was confirmed before.
        if (row.consumedAt || row.isDecoy || linkIsOver) throw linkExpired();
        return complete(tx, row, now);
      });
    },

    async status(id) {
      const [found] = await db
        .select({
          consumedAt: emailVerifications.consumedAt,
          outcome: emailVerifications.outcome,
        })
        .from(emailVerifications)
        .where(eq(emailVerifications.id, id));
      const { consumedAt, outcome } = orNotFound(found);
      if (!consumedAt) return { status: 'PENDING' };
      return {
        status: 'VERIFIED',
        outcome: PUBLIC_OUTCOMES.find((known) => known === outcome) ?? 'NOT_COMPLETED',
      };
    },
  };
}
