import { formatThaiDate } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';

import type { MailBlock } from './layout';

export interface BookingMailData {
  roomNumber: string;
  /** `YYYY-MM-DD`. */
  moveInDate: string;
  rentSatang: number;
  depositSatang: number;
}

export function bookingFacts(
  booking: BookingMailData,
  extra: readonly (readonly [string, string])[] = [],
): MailBlock {
  return {
    kind: 'facts',
    rows: [
      ['ห้อง', booking.roomNumber],
      ['วันที่จะเข้าพัก', formatThaiDate(booking.moveInDate)],
      ['ค่าเช่าต่อเดือน', formatBaht(booking.rentSatang)],
      ['เงินประกัน', formatBaht(booking.depositSatang)],
      ...extra,
    ],
  };
}

export const MANAGE_BOOKING = 'จัดการการจอง';
export const OTHER_ROOMS = 'ดูห้องที่ว่าง';
