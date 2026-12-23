import { BOOKING_COOLDOWN_MINUTES } from '@tew-resident/shared/booking-rules';
import { and, eq, isNull, or, sql } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { blocklistEntries, bookings } from '../../db/schema';
import { DomainError } from '../../http/errors';

/**
 * Who may not book or visit (AC-51, AC-53). Ask only once the email is proven (R16, G23): the
 * answer says something about its owner. Bookings call both checks, visits only the first.
 */
export interface Contact {
  /** Normalized (shared/email.ts). */
  email: string;
  /** Normalized (shared/phone.ts). */
  phone: string;
}

export async function isBlocked(db: Queryable, { email, phone }: Contact): Promise<boolean> {
  const [entry] = await db
    .select({ id: blocklistEntries.id })
    .from(blocklistEntries)
    .where(
      and(
        isNull(blocklistEntries.removedAt),
        or(
          and(eq(blocklistEntries.kind, 'EMAIL'), eq(blocklistEntries.value, email)),
          and(eq(blocklistEntries.kind, 'PHONE'), eq(blocklistEntries.value, phone)),
        ),
      ),
    )
    .limit(1);
  return entry !== undefined;
}

/** Throws CONTACT_BLOCKED. The message gives no reason; the page adds the phone and LINE. */
export async function assertNotBlocked(db: Queryable, contact: Contact): Promise<void> {
  if (await isBlocked(db, contact)) throw new DomainError('CONTACT_BLOCKED', 'กรุณาติดต่อหอพัก');
}

/**
 * Throws BOOKING_COOLDOWN with `retryAfter` for an hour after bookers cancelled a booking
 * themselves. By email only: nobody proves a phone number, so anyone could make its owner wait.
 */
export async function assertNoCooldown(db: Queryable, email: string): Promise<void> {
  const [cancelled] = await db
    .select({
      seconds: sql<number | null>`ceil(extract(epoch FROM max(${bookings.cancelledAt})
        + make_interval(mins => ${BOOKING_COOLDOWN_MINUTES}) - now()))::int`,
    })
    .from(bookings)
    .where(
      and(
        eq(sql`lower(${bookings.contactEmail})`, email),
        eq(bookings.status, 'CANCELLED'),
        eq(bookings.cancelledBy, 'BOOKER'),
      ),
    );
  const retryAfter = cancelled?.seconds ?? 0;
  if (retryAfter <= 0) return;
  const minutes = Math.ceil(retryAfter / 60);
  throw new DomainError('BOOKING_COOLDOWN', `คุณเพิ่งยกเลิกการจอง จองใหม่ได้ในอีก ${minutes} นาที`, {
    retryAfter,
  });
}
