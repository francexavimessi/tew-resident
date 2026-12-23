import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import { bookings, visits } from '../../db/schema';
import type { Booker } from './session';

/**
 * The bookings and visits a booker may see, as a condition for `where` (AC-8, R15). Ownership is
 * part of the query, so an item of someone else, or outside an ITEM session, is simply not found:
 *
 *   const [row] = await db.select(…).from(bookings).where(ownBookings(request.booker, id));
 *   return orNotFound(row);
 */
function own(
  booker: Booker,
  table: { id: PgColumn; contactEmail: PgColumn },
  itemId: string | null,
  id: string | undefined,
): SQL | undefined {
  const mine =
    booker.scope === 'EMAIL'
      ? sql`lower(${table.contactEmail}) = lower(${booker.email})`
      : itemId === null
        ? sql`false`
        : eq(table.id, itemId);
  return and(mine, id === undefined ? undefined : eq(table.id, id));
}

/** All of the booker's bookings, or the one with `id` if it is theirs. */
export const ownBookings = (booker: Booker, id?: string) =>
  own(booker, bookings, booker.bookingId, id);

/** All of the booker's visits, or the one with `id` if it is theirs. */
export const ownVisits = (booker: Booker, id?: string) => own(booker, visits, booker.visitId, id);
