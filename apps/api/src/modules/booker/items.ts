import { maskEmail } from '@tew-resident/shared/email';
import { maskName } from '@tew-resident/shared/name';
import { maskPhone } from '@tew-resident/shared/phone';
import type { BookerBooking, BookerItems, BookerVisit } from '@tew-resident/shared/schemas/booker';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';

import { type Queryable, queryAll } from '../../db/client';
import { bookings, rooms, visitRooms, visits, visitSlots } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { statusNow } from '../bookings/status';
import { privateFileUrl } from '../settings/payment-info';
import { isListedBooking, isListedVisit } from './lookup';
import { ownBookings, ownVisits } from './ownership';
import type { Booker } from './session';

/**
 * What bookers see of their own items (AC-12, R15). The queries name their columns and never read
 * the note of the admin, who decided, or anything about the contact elsewhere.
 */

interface ContactColumns {
  contactName: string;
  contactEmail: string;
  contactPhone: string;
}

const masked = ({ contactName, contactEmail, contactPhone }: ContactColumns) => ({
  name: maskName(contactName),
  email: maskEmail(contactEmail),
  phone: maskPhone(contactPhone),
});

type Cancelled = Pick<BookerBooking, 'cancelledBy'> & { cancelReason: string | null };

/** The dorm's reason only: the emails give the same one. */
const cancelReasonOf = ({ cancelledBy, cancelReason }: Cancelled) =>
  cancelledBy === 'ADMIN' ? cancelReason : null;

async function readBookings(db: Queryable, where: SQL | undefined): Promise<BookerBooking[]> {
  const rows = await db
    .select({
      id: bookings.id,
      roomNumber: rooms.number,
      status: statusNow,
      moveInDate: bookings.moveInDate,
      rentSatang: bookings.quotedRentSatang,
      depositSatang: bookings.quotedDepositSatang,
      holdExpiresAt: bookings.holdExpiresAt,
      depositSlipFileId: bookings.depositSlipFileId,
      contactName: bookings.contactName,
      contactEmail: bookings.contactEmail,
      contactPhone: bookings.contactPhone,
      createdAt: bookings.createdAt,
      cancelledBy: bookings.cancelledBy,
      cancelReason: bookings.cancelReason,
      rejectReason: bookings.rejectReason,
    })
    .from(bookings)
    .innerJoin(rooms, eq(rooms.id, bookings.roomId))
    .where(where)
    .orderBy(desc(bookings.createdAt), desc(bookings.id));
  return rows.map((row) => ({
    id: row.id,
    roomNumber: row.roomNumber,
    status: row.status,
    moveInDate: row.moveInDate,
    rentSatang: row.rentSatang,
    depositSatang: row.depositSatang,
    holdExpiresAt: row.status === 'PENDING' ? (row.holdExpiresAt?.toISOString() ?? null) : null,
    depositSlipUrl: row.depositSlipFileId === null ? null : privateFileUrl(row.depositSlipFileId),
    contact: masked(row),
    createdAt: row.createdAt.toISOString(),
    cancelledBy: row.cancelledBy,
    reason: row.status === 'REJECTED' ? row.rejectReason : cancelReasonOf(row),
  }));
}

async function readVisits(db: Queryable, where: SQL | undefined): Promise<BookerVisit[]> {
  const rows = await db
    .select({
      id: visits.id,
      status: visits.status,
      startsAt: visitSlots.startsAt,
      endsAt: visitSlots.endsAt,
      roomNumbers: sql<string[]>`ARRAY(
        SELECT ${rooms.number} FROM ${visitRooms}
        INNER JOIN ${rooms} ON ${rooms.id} = ${visitRooms.roomId}
        WHERE ${visitRooms.visitId} = ${visits.id}
        ORDER BY length(${rooms.number}), ${rooms.number})`,
      contactName: visits.contactName,
      contactEmail: visits.contactEmail,
      contactPhone: visits.contactPhone,
      createdAt: visits.createdAt,
      cancelledBy: visits.cancelledBy,
      cancelReason: visits.cancelReason,
    })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(where)
    .orderBy(desc(visits.createdAt), desc(visits.id));
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    roomNumbers: row.roomNumbers,
    contact: masked(row),
    createdAt: row.createdAt.toISOString(),
    cancelledBy: row.cancelledBy,
    reason: cancelReasonOf(row),
  }));
}

/**
 * Everything the session may see, newest first. With an EMAIL session that ends after 180 days
 * (lookup.ts); the one item of a manage link is shown for as long as the session lasts.
 */
export async function listItems(db: Queryable, booker: Booker): Promise<BookerItems> {
  const isWhole = booker.scope === 'EMAIL';
  const [ownedBookings, ownedVisits] = await queryAll<[BookerBooking[], BookerVisit[]]>(
    db,
    () => readBookings(db, and(ownBookings(booker), isWhole ? isListedBooking : undefined)),
    () => readVisits(db, and(ownVisits(booker), isWhole ? isListedVisit : undefined)),
  );
  return { bookings: ownedBookings, visits: ownedVisits };
}

/** Throws NOT_FOUND for a booking that is not theirs. */
export const readOwnBooking = async (
  db: Queryable,
  booker: Booker,
  id: string,
): Promise<BookerBooking> => orNotFound((await readBookings(db, ownBookings(booker, id)))[0]);

/** Throws NOT_FOUND for a visit that is not theirs. */
export const readOwnVisit = async (
  db: Queryable,
  booker: Booker,
  id: string,
): Promise<BookerVisit> => orNotFound((await readVisits(db, ownVisits(booker, id)))[0]);
