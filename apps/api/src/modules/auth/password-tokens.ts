import {
  minPasswordLength,
  passwordTooShortMessage,
  type UserRole,
} from '@tew-resident/shared/schemas/auth';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { outboxEvents, passwordTokens, rateEvents, users } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import type { RateKeys, RateLimit } from '../../security/rate-limit';
import { takeRateLimits } from '../../security/rate-limit';
import { hashToken } from '../../security/tokens';
import { notifyOutbox, recordEvent } from '../notifications/outbox';
import { hashPassword } from './password';
import { type Client, type NewSession, openSession, revokeUserSessions } from './session';

/**
 * Emailed links to set the first password (72 hours) or a new one (30 minutes). The email channel
 * creates the token when it sends (channels/email-user.ts); here links are asked for and used.
 */

const HOUR = 60;

/** Every request counts, whether or not the account exists. */
const resetLimits = (keys: RateKeys, email: string, ip: string): RateLimit[] => [
  { kind: 'RESET_REQUEST', key: keys.email(email), max: 3, windowMinutes: HOUR },
  { kind: 'RESET_REQUEST', key: keys.ip(ip), max: 10, windowMinutes: HOUR },
];

/**
 * Asks for a reset email, if there is an open account with this email. The caller cannot tell
 * which: the result, the statements and the commit are the same (R16). An account that never set a
 * password gets the email too, for someone whose first link has expired.
 */
export async function requestReset(
  { db, keys }: { db: Database; keys: RateKeys },
  email: string,
  ip: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await takeRateLimits(tx, resetLimits(keys, email, ip));
    // recordEvent in one statement that does nothing for an unknown email.
    await tx.execute(sql`
      INSERT INTO ${outboxEvents} (type, entity, entity_id)
      SELECT 'PASSWORD_RESET_REQUESTED', 'user', ${users.id} FROM ${users}
      WHERE lower(${users.email}) = ${email} AND ${users.isActive}`);
    await notifyOutbox(tx);
  });
}

/**
 * Has the link to set the first password emailed, once `tx` commits. For check-in (T21), also when
 * the account already existed.
 */
export async function issueSetPassword(
  tx: Transaction,
  userId: string,
  actorUserId: string | null = null,
): Promise<void> {
  await recordEvent(tx, {
    type: 'RESIDENT_ACCOUNT_READY',
    entity: 'user',
    entityId: userId,
    actorUserId,
  });
}

/** Ends every unused link of a person: after a password change, or when their email changes. */
export async function revokePasswordTokens(db: Queryable, userId: string): Promise<void> {
  await db
    .update(passwordTokens)
    .set({ usedAt: sql`now()` })
    .where(and(eq(passwordTokens.userId, userId), isNull(passwordTokens.usedAt)));
}

/** Lets a person in whose email was locked by wrong passwords, once they have a new password. */
export async function forgetFailedLogins(
  db: Queryable,
  keys: RateKeys,
  email: string,
): Promise<void> {
  await db
    .delete(rateEvents)
    .where(
      and(
        eq(rateEvents.kind, 'LOGIN_FAIL'),
        eq(rateEvents.keyHmac, keys.email(email.toLowerCase())),
      ),
    );
}

/** For the password someone chose; `field` is where the form shows the message. */
export function assertPasswordLength(role: UserRole, password: string, field: string): void {
  const length = minPasswordLength(role);
  if (password.length >= length) return;
  throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
    fields: { [field]: passwordTooShortMessage(length) },
  });
}

const linkExpired = () => new DomainError('LINK_EXPIRED', 'ลิงก์หมดอายุหรือถูกใช้แล้ว กรุณาขอลิงก์ใหม่');

const isUsable = and(isNull(passwordTokens.usedAt), gt(passwordTokens.expiresAt, sql`now()`));

/**
 * Sets the password with an emailed link and signs the person in. Works once: of two requests with
 * the same token, one wins. Everything the old password opened ends: sessions and other links.
 *
 * Failed logins of this email are forgotten, so an owner whom somebody locked out by guessing is
 * back in, on every device. They still count against the addresses they came from.
 */
export async function consume(
  { db, keys }: { db: Database; keys: RateKeys },
  token: string,
  password: string,
  client: Client,
): Promise<NewSession> {
  const tokenHash = hashToken(token);
  const [link] = await db
    .select({
      userId: passwordTokens.userId,
      role: users.role,
      usable: sql<boolean>`${isUsable} AND ${users.isActive}`,
    })
    .from(passwordTokens)
    .innerJoin(users, eq(users.id, passwordTokens.userId))
    .where(eq(passwordTokens.tokenHash, tokenHash));
  if (!link) throw new DomainError('NOT_FOUND', 'ลิงก์ไม่ถูกต้อง กรุณาขอลิงก์ใหม่');
  if (!link.usable) throw linkExpired();
  // Before the link is used up, so the person can try a longer password with it.
  assertPasswordLength(link.role, password, 'password');

  const passwordHash = await hashPassword(password); // slow, so not inside the transaction
  return db.transaction(async (tx) => {
    // Everything that changes a password locks the account first, then its links and sessions.
    const [user] = await tx
      .select({ id: users.id, role: users.role, email: users.email, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, link.userId))
      .for('update');
    const [used] = await tx
      .update(passwordTokens)
      .set({ usedAt: sql`now()` })
      .where(and(eq(passwordTokens.tokenHash, tokenHash), isUsable))
      .returning({ id: passwordTokens.id });
    if (!user?.isActive || !used) throw linkExpired();

    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: false })
      .where(eq(users.id, user.id));
    await revokePasswordTokens(tx, user.id);
    await revokeUserSessions(tx, user.id);
    await forgetFailedLogins(tx, keys, user.email);
    return openSession(tx, user, client);
  });
}
