import { bookingFacts, type BookingMailData, OTHER_ROOMS } from './booking-facts';
import { type DormIdentity, NOTICE_CONTACT, renderMail } from './layout';

export function bookingRejectedMail(
  dorm: DormIdentity,
  data: BookingMailData & { reason: string | null; roomsUrl: string },
) {
  return renderMail(dorm, {
    subject: `การจองห้อง ${data.roomNumber} ไม่ได้รับอนุมัติ`,
    blocks: [
      { kind: 'text', text: 'ขออภัย หอพักไม่สามารถรับการจองนี้ได้' },
      bookingFacts(data, data.reason ? [['เหตุผล', data.reason]] : []),
      { kind: 'link', label: OTHER_ROOMS, url: data.roomsUrl },
    ],
    notice: NOTICE_CONTACT,
  });
}
