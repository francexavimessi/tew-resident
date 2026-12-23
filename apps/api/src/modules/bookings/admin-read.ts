import type {
  AdminBookingDetail,
  AdminBookingItem,
  AdminBookingsPage,
  BookingsQuery,
} from '@tew-resident/shared/schemas/admin-bookings';
import type { BookerEmail, ContactStanding } from '@tew-resident/shared/schemas/contacts';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { type Queryable, queryAll } from '../../db/client';
import { bookings, files, rooms, roomTypes, tenancies, users } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { contactStanding } from '../contacts/standing';
import { latestBookerEmail } from '../notifications/booker-email';
import { privateFileUrl } from '../settings/payment-info';
import { statusNow } from './status';
import type { BookingRow } from './transition';

/** Bookings as admins see them, with the whole contact (AC-13, AC-49, AC-53). */

const iso = (time: Date | null) => time?.toISOString() ?? null;

type Shown = Pick<
  BookingRow,
  | 'id'
  | 'status'
  | 'source'
  | 'moveInDate'
  | 'contactName'
  | 'contactEmail'
  | 'contactPhone'
  | 'quotedRentSatang'
  | 'quotedDepositSatang'
  | 'holdExpiresAt'
  | 'depositSlipFileId'
  | 'createdAt'
>;

const toItem = (booking: Shown, roomNumber: string): AdminBookingItem => ({
  id: booking.id,
  roomNumber,
  status: booking.status,
  source: booking.source,
  moveInDate: booking.moveInDate,
  contact: {
    name: booking.contactName,
    email: booking.contactEmail,
    phone: booking.contactPhone,
  },
  rentSatang: booking.quotedRentSatang,
  depositSatang: booking.quotedDepositSatang,
  holdExpiresAt: booking.status === 'PENDING' ? iso(booking.holdExpiresAt) : null,
  hasDepositSlip: booking.depositSlipFileId !== null,
  createdAt: booking.createdAt.toISOString(),
});

export async function listBookings(
  db: Queryable,
  { status, source, page, pageSize }: BookingsQuery,
): Promise<AdminBookingsPage> {
  const where: SQL | undefined = and(
    status === undefined ? undefined : eq(statusNow, status),
    source === undefined ? undefined : eq(bookings.source, source),
  );
  const [rows, total] = await Promise.all([
    db
      .select({
        roomNumber: rooms.number,
        booking: {
          id: bookings.id,
          status: statusNow,
          source: bookings.source,
          moveInDate: bookings.moveInDate,
          contactName: bookings.contactName,
          contactEmail: bookings.contactEmail,
          contactPhone: bookings.contactPhone,
          quotedRentSatang: bookings.quotedRentSatang,
          quotedDepositSatang: bookings.quotedDepositSatang,
          holdExpiresAt: bookings.holdExpiresAt,
          depositSlipFileId: bookings.depositSlipFileId,
          createdAt: bookings.createdAt,
        },
      })
      .from(bookings)
      .innerJoin(rooms, eq(rooms.id, bookings.roomId))
      .where(where)
      .orderBy(desc(bookings.createdAt), desc(bookings.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(bookings, where),
  ]);
  return {
    items: rows.map(({ booking, roomNumber }) => toItem(booking, roomNumber)),
    page,
    pageSize,
    total,
  };
}

const creators = alias(users, 'creators');
const deciders = alias(users, 'deciders');

/** Throws NOT_FOUND. */
export async function readBooking(db: Queryable, id: string): Promise<AdminBookingDetail> {
  const [found] = await db
    .select({
      booking: bookings,
      status: statusNow,
      roomNumber: rooms.number,
      roomTypeName: roomTypes.nameTh,
      slipMime: files.mime,
      createdBy: { id: creators.id, fullName: creators.fullName },
      decidedBy: { id: deciders.id, fullName: deciders.fullName },
      tenancyId: tenancies.id,
    })
    .from(bookings)
    .innerJoin(rooms, eq(rooms.id, bookings.roomId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .leftJoin(files, eq(files.id, bookings.depositSlipFileId))
    .leftJoin(creators, eq(creators.id, bookings.createdByAdminId))
    .leftJoin(deciders, eq(deciders.id, bookings.decidedBy))
    .leftJoin(tenancies, eq(tenancies.bookingId, bookings.id))
    .where(eq(bookings.id, id));
  const { booking: stored, status, slipMime, ...rest } = orNotFound(found);
  const booking = { ...stored, status };
  const contact = { email: booking.contactEmail.toLowerCase(), phone: booking.contactPhone };
  const [standing, bookerEmail] = await queryAll<[ContactStanding, BookerEmail | null]>(
    db,
    () => contactStanding(db, contact),
    () => latestBookerEmail(db, 'booking', id),
  );
  return {
    ...toItem(booking, rest.roomNumber),
    roomTypeName: rest.roomTypeName,
    depositSlip:
      booking.depositSlipFileId === null
        ? null
        : {
            url: privateFileUrl(booking.depositSlipFileId),
            isPdf: slipMime === 'application/pdf',
          },
    consentAt: iso(booking.consentAt),
    emailVerifiedAt: iso(booking.emailVerifiedAt),
    adminNote: booking.adminNote,
    createdBy: rest.createdBy,
    decidedBy: rest.decidedBy,
    decidedAt: iso(booking.decidedAt),
    rejectReason: booking.rejectReason,
    cancelReason: booking.cancelReason,
    cancelledBy: booking.cancelledBy,
    cancelledAt: iso(booking.cancelledAt),
    expiredAt: status === 'EXPIRED' ? iso(booking.expiredAt ?? booking.holdExpiresAt) : null,
    checkedInAt: iso(booking.checkedInAt),
    visitId: booking.visitId,
    tenancyId: rest.tenancyId,
    standing,
    bookerEmail,
  };
}
