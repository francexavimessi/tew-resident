import { and, eq, gt, type SQL, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Queryable, Transaction } from '../../db/client';
import { lockRoom } from '../../db/room-lock';
import { bookings } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { type BookingStatus, holdExpired, wrongStatus } from './errors';

export type BookingRow = typeof bookings.$inferSelect;

/**
 * Locks the room of the one booking that `which` matches and returns the booking as it is then.
 * Throws NOT_FOUND. The hold can still end meanwhile (expire.ts), so change it with `moveBooking`.
 */
export async function lockBooking(tx: Transaction, which: SQL | undefined): Promise<BookingRow> {
  const [found] = await tx
    .select({ id: bookings.id, roomId: bookings.roomId })
    .from(bookings)
    .where(which);
  const { id, roomId } = orNotFound(found);
  await lockRoom(tx, roomId);
  const [booking] = await tx.select().from(bookings).where(eq(bookings.id, id));
  return orNotFound(booking);
}

interface Move {
  from: BookingStatus;
  /** Only while the hold lasts. */
  needsHold?: boolean;
}

/** HOLD_EXPIRED or INVALID_TRANSITION: why a booking in this status cannot be changed. */
function refusal(status: BookingStatus, { from, needsHold = false }: Move) {
  const isOver = status === 'EXPIRED' || status === from;
  return needsHold && isOver ? holdExpired() : wrongStatus(status);
}

const isHeld = gt(bookings.holdExpiresAt, currentTime);

/**
 * Throws what `moveBooking` would throw now, or NOT_FOUND. Locks nothing, so it promises nothing:
 * for finding out before slow work that the work would be in vain.
 */
export async function assertMovable(
  db: Queryable,
  which: SQL | undefined,
  move: Move,
): Promise<void> {
  const [found] = await db
    .select({ status: bookings.status, held: sql<boolean>`coalesce(${isHeld}, false)` })
    .from(bookings)
    .where(which);
  const { status, held } = orNotFound(found);
  if (status !== move.from || (move.needsHold && !held)) throw refusal(status, move);
}

/**
 * The guarded UPDATE of a locked booking (plan A3, step 4). It changes the row only while the
 * status is `from` and, with `needsHold`, the hold has not ended by the clock at this moment.
 * What ends a booking needs no hold; what goes on with it does, swept or not.
 */
export async function moveBooking(
  tx: Transaction,
  id: string,
  move: Move,
  changes: Partial<{ [Column in keyof BookingRow]: BookingRow[Column] | SQL }>,
): Promise<BookingRow> {
  const [moved] = await tx
    .update(bookings)
    .set(changes)
    .where(
      and(eq(bookings.id, id), eq(bookings.status, move.from), move.needsHold ? isHeld : undefined),
    )
    .returning();
  if (moved) return moved;
  const [now] = await tx
    .select({ status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, id));
  throw refusal(orNotFound(now).status, move);
}
