import { eq, sql } from 'drizzle-orm';

import type { Transaction } from './client';
import { users } from './schema';

/**
 * The one order in which transactions lock what they share. Skip what you do not need, but never
 * go back up: two transactions that lock in opposite orders wait for each other for ever.
 *
 *   1. the row of the verification request     verification/service.ts
 *   2. the email                               lockEmail
 *   3. the visit slot, then the visit          T23
 *   4. the room, by id if there are several    lockRoom (room-lock.ts)
 *   5. bookings and tenancies, bookings by id  the guarded UPDATE, expire.ts
 *   6. accounts: admins by id, then residents  lockActingAdmin, tenancies/account.ts, users/service.ts
 *
 * 4: whoever changes a booking, a tenancy or the maintenance flag holds the room. The one exception
 * is an ended hold (expire.ts), which can be of another room: there the booking row itself, and a
 * condition on its status in every UPDATE, keep the two apart.
 *
 * 6: every audit row refers to the admin who acts, and that reference locks the admin's row a
 * little (KEY SHARE). Closing an account locks all admins and then the account. So a transaction
 * that locks somebody else's account locks the acting admin first.
 */

/**
 * One at a time for everything that depends on what an email has booked or visited (AC-11, AC-51,
 * AC-54), until `tx` ends. `email` in any letter case.
 */
export async function lockEmail(tx: Transaction, email: string): Promise<void> {
  const key = `email:${email.toLowerCase()}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/** Before the account of somebody else (6). Keeps the admin from being closed, not from acting. */
export async function lockActingAdmin(tx: Transaction, adminId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, adminId)).for('key share');
}
