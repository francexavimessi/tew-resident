import { bookingFacts, type BookingMailData, OTHER_ROOMS } from './booking-facts';
import { type DormIdentity, NOTICE_CONTACT, renderMail } from './layout';

export function bookingCancelledMail(
  dorm: DormIdentity,
  data: BookingMailData & { byBooker: boolean; reason: string | null; roomsUrl: string },
) {
  return renderMail(dorm, {
    subject: `ยกเลิกการจองห้อง ${data.roomNumber} แล้ว`,
    blocks: [
      {
        kind: 'text',
        text: data.byBooker ? 'การจองของคุณถูกยกเลิกตามที่คุณขอแล้ว' : 'หอพักยกเลิกการจองของคุณแล้ว',
      },
      bookingFacts(data, data.reason ? [['เหตุผล', data.reason]] : []),
      { kind: 'link', label: OTHER_ROOMS, url: data.roomsUrl },
    ],
    notice: NOTICE_CONTACT,
  });
}
