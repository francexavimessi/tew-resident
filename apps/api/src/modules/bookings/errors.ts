import { reasonSchema } from '@tew-resident/shared/schemas/booking';

import { isPgError, PG_ERROR } from '../../db/errors';
import type { bookings } from '../../db/schema';
import { DomainError } from '../../http/errors';

export type BookingStatus = (typeof bookings.$inferSelect)['status'];

/** VALIDATION that says what is wrong in the message too: a refusal passes on no `fields`. */
export const invalid = (field: string, message: string) =>
  new DomainError('VALIDATION', message, { fields: { [field]: message } });

/** Taken in the last moment, or no longer offered at all. */
export const roomNotAvailable = (isReserved = true) =>
  new DomainError(
    'ROOM_NOT_AVAILABLE',
    isReserved ? 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น' : 'ห้องนี้ไม่ว่างแล้ว กรุณาเลือกห้องอื่น',
  );

export const activeBookingExists = () =>
  new DomainError('ACTIVE_BOOKING_EXISTS', 'อีเมลนี้มีการจองที่ยังดำเนินการอยู่ 1 รายการ');

export const depositSlipRequired = () =>
  new DomainError('DEPOSIT_SLIP_REQUIRED', 'กรุณาแนบสลิปมัดจำก่อนส่งคำขอจอง');

export const holdExpired = () =>
  new DomainError('HOLD_EXPIRED', 'การจองนี้หมดเวลาถือห้องแล้ว กรุณาจองใหม่');

const IS_NOW: Record<BookingStatus, string> = {
  PENDING: 'ยังรออนุมัติ',
  APPROVED: 'ได้รับอนุมัติแล้ว',
  REJECTED: 'ถูกปฏิเสธไปแล้ว',
  CANCELLED: 'ถูกยกเลิกไปแล้ว',
  EXPIRED: 'หมดเวลาไปแล้ว',
  CHECKED_IN: 'เช็กอินไปแล้ว',
};

export const wrongStatus = (status: BookingStatus) =>
  new DomainError('INVALID_TRANSITION', `การจองนี้${IS_NOW[status]} จึงทำรายการนี้ไม่ได้`);

/** The error for whoever lost a race that only the unique indexes decided (AC-10, AC-11). */
export function toBookingError(error: unknown): unknown {
  const violates = (index: string) => isPgError(error, PG_ERROR.UNIQUE_VIOLATION, index);
  if (violates('bookings_one_active_per_room_uq')) return roomNotAvailable();
  if (violates('bookings_one_active_per_email_uq')) return activeBookingExists();
  return error;
}

/** The reason, trimmed. Throws VALIDATION without one (AC-13). */
export function requireReason(typed: string): string {
  const reason = reasonSchema.safeParse(typed);
  if (reason.success) return reason.data;
  throw invalid('reason', reason.error.issues[0]?.message ?? 'กรุณาระบุเหตุผล');
}
