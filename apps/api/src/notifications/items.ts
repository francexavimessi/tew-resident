import { asc, eq } from 'drizzle-orm';

import type { Transaction } from '../db/client';
import { bookings, rooms, visitRooms, visits, visitSlots } from '../db/schema';

/**
 * Loads the booking or visit of an event as it is now. The row is locked (FOR SHARE) until the
 * transaction ends: its status cannot change before a manage link that depends on it is saved.
 */

export async function loadBooking(tx: Transaction, id: string) {
  const [row] = await tx
    .select({ booking: bookings, roomNumber: rooms.number })
    .from(bookings)
    .innerJoin(rooms, eq(rooms.id, bookings.roomId))
    .where(eq(bookings.id, id))
    .for('share', { of: bookings });
  return row && { ...row.booking, roomNumber: row.roomNumber };
}

export async function loadVisit(tx: Transaction, id: string) {
  const [visit] = await tx.select().from(visits).where(eq(visits.id, id)).for('share');
  if (!visit) return undefined;
  // Not joined above: while that waits for a visit that is being moved, the join would keep the old
  // slot, no longer match, and lose the visit.
  const [slot] = await tx
    .select({ startsAt: visitSlots.startsAt })
    .from(visitSlots)
    .where(eq(visitSlots.id, visit.slotId));
  if (!slot) return undefined;
  const roomRows = await tx
    .select({ number: rooms.number })
    .from(visitRooms)
    .innerJoin(rooms, eq(rooms.id, visitRooms.roomId))
    .where(eq(visitRooms.visitId, id))
    .orderBy(asc(rooms.number));
  return {
    ...visit,
    startsAt: slot.startsAt,
    roomNumbers: roomRows.map(({ number }) => number),
  };
}
