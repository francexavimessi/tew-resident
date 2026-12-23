import { eq, type SQL, sql } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { bookings, visits } from '../../db/schema';
import { statusNow } from '../bookings/status';
import type { Contact } from './policy';

/** What admins see about a contact before they decide (AC-53). */
export interface ContactRecord {
  /** All bookings, in every status. */
  bookings: number;
  cancelledByBooker: number;
  expired: number;
  rejected: number;
  /** Viewings they did not come to. */
  noShows: number;
}

/** Email and phone apart: the same person may have used several of one with one of the other. */
export interface ContactHistory {
  email: ContactRecord;
  phone: ContactRecord;
}

async function recordOf(db: Queryable, ofBookings: SQL, ofVisits: SQL): Promise<ContactRecord> {
  const count = (condition: SQL) => sql<number>`count(*) FILTER (WHERE ${condition})::int`;
  const [counted] = await db
    .select({
      bookings: sql<number>`count(*)::int`,
      cancelledByBooker: count(
        sql`${bookings.status} = 'CANCELLED' AND ${bookings.cancelledBy} = 'BOOKER'`,
      ),
      expired: count(eq(statusNow, 'EXPIRED')),
      rejected: count(eq(bookings.status, 'REJECTED')),
    })
    .from(bookings)
    .where(ofBookings);
  const [missed] = await db
    .select({ noShows: count(eq(visits.status, 'NO_SHOW')) })
    .from(visits)
    .where(ofVisits);
  if (!counted || !missed) throw new Error('count returned no row');
  return { ...counted, ...missed };
}

export async function contactHistory(
  db: Queryable,
  { email, phone }: Contact,
): Promise<ContactHistory> {
  return {
    email: await recordOf(
      db,
      eq(sql`lower(${bookings.contactEmail})`, email),
      eq(sql`lower(${visits.contactEmail})`, email),
    ),
    phone: await recordOf(db, eq(bookings.contactPhone, phone), eq(visits.contactPhone, phone)),
  };
}
