import { formatThaiDate, formatThaiDateTime, formatThaiDayTime } from '@tew-resident/shared/dates';

import type { Database } from '../db/client';
import type { DeliveryEvent } from './channels/types';
import { loadBooking, loadVisit } from './items';

/** An event in the words of the back office. Has no contact details of the booker (R2). */
export interface AdminMessage {
  title: string;
  facts: [label: string, value: string][];
  /** Path in the web app that opens the item. */
  linkPath: string;
}

const BOOKING_TITLES: Partial<Record<DeliveryEvent['type'], string>> = {
  BOOKING_CREATED: 'มีการจองใหม่',
  BOOKING_CANCELLED_BY_BOOKER: 'ผู้จองยกเลิกการจอง',
  DEPOSIT_SLIP_UPLOADED: 'มีสลิปมัดจำใหม่',
};

const VISIT_TITLES: Partial<Record<DeliveryEvent['type'], string>> = {
  VISIT_CREATED: 'มีนัดดูห้องใหม่',
  VISIT_CANCELLED_BY_BOOKER: 'ผู้นัดยกเลิกนัดดูห้อง',
};

/** The message of an admin event, or null when its item no longer exists. */
export async function describeForAdmin(
  db: Database,
  { type, entityId }: DeliveryEvent,
): Promise<AdminMessage | null> {
  if (type === 'MAIL_CAP_REACHED') {
    return {
      title: 'ส่งอีเมลครบเพดานต่อชั่วโมงแล้ว คำขอใหม่ถูกพักไว้ชั่วคราว',
      facts: [],
      linkPath: '/admin/settings',
    };
  }
  if (!entityId) return null;

  const bookingTitle = BOOKING_TITLES[type];
  if (bookingTitle) {
    const booking = await db.transaction((tx) => loadBooking(tx, entityId));
    return booking
      ? {
          title: `${bookingTitle} ห้อง ${booking.roomNumber}`,
          facts: [
            ['ห้อง', booking.roomNumber],
            ['วันที่จะเข้าพัก', formatThaiDate(booking.moveInDate)],
          ],
          linkPath: `/admin/bookings?id=${entityId}`,
        }
      : null;
  }

  const visitTitle = VISIT_TITLES[type];
  if (visitTitle) {
    const visit = await db.transaction((tx) => loadVisit(tx, entityId));
    return visit
      ? {
          title: `${visitTitle} ${formatThaiDayTime(visit.startsAt)}`,
          facts: [
            ['วันและเวลา', formatThaiDateTime(visit.startsAt)],
            ['ห้อง', visit.roomNumbers.join(', ') || '-'],
          ],
          linkPath: `/admin/visits?id=${entityId}`,
        }
      : null;
  }

  // P3 adds the room and month once their tables exist (T35-T38).
  if (type === 'BILL_SLIP_UPLOADED') {
    return { title: 'มีสลิปชำระบิลใหม่', facts: [], linkPath: `/admin/bills?id=${entityId}` };
  }
  if (type === 'MAINTENANCE_CREATED') {
    return { title: 'มีแจ้งซ่อมใหม่', facts: [], linkPath: `/admin/maintenance?id=${entityId}` };
  }
  throw new Error(`no admin message for ${type}`);
}
