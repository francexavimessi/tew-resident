import type { CheckInRequest, CheckOutRequest } from '@tew-resident/shared/schemas/booking';
import { and, eq, sql } from 'drizzle-orm';

import { bangkokDay, bangkokToday, currentTime } from '../../db/clock';
import type { Database, Transaction } from '../../db/client';
import { isPgError, PG_ERROR } from '../../db/errors';
import { lockRoom } from '../../db/room-lock';
import { bookings, rooms, tenancies } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { recordAudit } from '../audit/log';
import { issueSetPassword } from '../auth/password-tokens';
import { revokeForItem } from '../booker/manage-links';
import { invalid } from '../bookings/errors';
import { lockBooking, moveBooking } from '../bookings/transition';
import { type AccountResult, openResidentAccount } from './account';

/** Moving in and out (AC-15, AC-16). Each is one transaction, in the order of db/lock-order.ts. */

export interface CheckedIn {
  tenancyId: string;
  userId: string;
  /** Not CREATED: tell the admin that this email had an account, in case it was mistyped. */
  account: AccountResult;
}

/** Someone may move in some days before or after the contract starts, but not a year. */
async function assertPlausibleStart(tx: Transaction, startDate: string): Promise<void> {
  const { rows } = await tx.execute<{ first: string; last: string }>(sql`
    SELECT ${bangkokDay(sql`${currentTime} - interval '1 year'`)} AS first,
           ${bangkokDay(sql`${currentTime} + interval '1 year'`)} AS last`);
  const range = orNotFound(rows[0]);
  if (startDate < range.first || startDate > range.last) {
    throw invalid('startDate', 'วันเริ่มสัญญาต้องห่างจากวันนี้ไม่เกิน 1 ปี (ใช้ปี ค.ศ.)');
  }
}

function toTenancyError(error: unknown): unknown {
  const violates = (index: string) => isPgError(error, PG_ERROR.UNIQUE_VIOLATION, index);
  if (violates('tenancies_one_active_per_user_uq')) {
    return new DomainError(
      'ACTIVE_TENANCY_EXISTS',
      'ผู้อาศัยคนนี้ยังมีสัญญาเช่าห้องอื่นอยู่ กรุณาเช็กเอาต์ห้องเดิมก่อน',
    );
  }
  if (violates('tenancies_one_active_per_room_uq')) {
    return new DomainError('ROOM_IN_USE', 'ห้องนี้ยังมีผู้อาศัยอยู่ กรุณาเช็กเอาต์ก่อน');
  }
  return error;
}

/**
 * APPROVED → CHECKED_IN: the tenancy, at the price agreed on when booking, the account of the
 * resident (account.ts) and an email with a link to set its password, also for an account that had
 * one before.
 *
 * Throws NOT_FOUND, INVALID_TRANSITION, VALIDATION (`startDate`), EMAIL_IS_ADMIN,
 * ACTIVE_TENANCY_EXISTS (they still live in another room) or ROOM_IN_USE.
 */
export async function checkIn(
  db: Database,
  adminId: string,
  bookingId: string,
  { startDate, startWaterReading, startElectricReading }: CheckInRequest,
): Promise<CheckedIn> {
  try {
    return await db.transaction(async (tx) => {
      await lockBooking(tx, eq(bookings.id, bookingId));
      const booking = await moveBooking(
        tx,
        bookingId,
        { from: 'APPROVED' },
        { status: 'CHECKED_IN', checkedInAt: sql`now()` },
      );
      await assertPlausibleStart(tx, startDate);
      const { userId, account } = await openResidentAccount(
        tx,
        {
          email: booking.contactEmail.toLowerCase(),
          fullName: booking.contactName,
          phone: booking.contactPhone,
        },
        adminId,
      );
      const [tenancy] = await tx
        .insert(tenancies)
        .values({
          roomId: booking.roomId,
          userId,
          bookingId,
          startDate,
          monthlyRentSatang: booking.quotedRentSatang,
          depositSatang: booking.quotedDepositSatang,
          startWaterReading,
          startElectricReading,
        })
        .returning({ id: tenancies.id });
      const { id: tenancyId } = orNotFound(tenancy);
      await revokeForItem(tx, { bookingId });
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        {
          action: 'BOOKING_CHECKED_IN',
          entity: 'booking',
          entityId: bookingId,
          data: { tenancyId, userId, account },
        },
      );
      await issueSetPassword(tx, userId, adminId);
      return { tenancyId, userId, account };
    });
  } catch (error) {
    throw toTenancyError(error);
  }
}

/**
 * ACTIVE → ENDED. The person is no longer a resident from the commit on, whatever `endDate` says:
 * every request reads the tenancy. They stay signed in and can still open their old bills. The room
 * is AVAILABLE or MAINTENANCE at once too, so `endDate` cannot be in the future; the one exception
 * is a tenancy that has not started, which ends on its first day.
 *
 * Bookings are left alone. There is none that holds the room, since an occupied room takes none.
 *
 * Throws NOT_FOUND, INVALID_TRANSITION or VALIDATION (`endDate`).
 */
export async function checkOut(
  db: Database,
  adminId: string,
  tenancyId: string,
  { endDate, roomStatus }: CheckOutRequest,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ roomId: tenancies.roomId, startDate: tenancies.startDate })
      .from(tenancies)
      .where(eq(tenancies.id, tenancyId));
    const { roomId, startDate } = orNotFound(found);
    await lockRoom(tx, roomId);

    const today = await bangkokToday(tx);
    if (endDate < startDate) throw invalid('endDate', 'วันย้ายออกต้องไม่ก่อนวันเริ่มสัญญา');
    if (endDate > (today > startDate ? today : startDate)) {
      throw invalid('endDate', 'วันย้ายออกต้องไม่เกินวันนี้');
    }
    const ended = await tx
      .update(tenancies)
      .set({ status: 'ENDED', endDate, endedBy: adminId })
      .where(and(eq(tenancies.id, tenancyId), eq(tenancies.status, 'ACTIVE')))
      .returning({ id: tenancies.id });
    if (ended.length === 0) {
      throw new DomainError('INVALID_TRANSITION', 'สัญญานี้สิ้นสุดไปแล้ว');
    }
    await tx
      .update(rooms)
      .set({ isUnderMaintenance: roomStatus === 'MAINTENANCE' })
      .where(eq(rooms.id, roomId));
    await recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      {
        action: 'TENANCY_ENDED',
        entity: 'tenancy',
        entityId: tenancyId,
        data: { roomId, roomStatus },
      },
    );
  });
}
