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
  const [row] = await tx
    .select({ visit: visits, startsAt: visitSlots.startsAt })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(eq(visits.id, id))
    .for('share', { of: visits });
  if (!row) return undefined;
  const roomRows = await tx
    .select({ number: rooms.number })
    .from(visitRooms)
    .innerJoin(rooms, eq(rooms.id, visitRooms.roomId))
    .where(eq(visitRooms.visitId, id))
    .orderBy(asc(rooms.number));
  return {
    ...row.visit,
    startsAt: row.startsAt,
    roomNumbers: roomRows.map(({ number }) => number),
  };
}
