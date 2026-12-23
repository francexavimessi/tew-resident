import { bookingFacts, type BookingMailData, OTHER_ROOMS } from './booking-facts';
import { type DormIdentity, NOTICE_CONTACT, renderMail } from './layout';

export function bookingExpiredMail(
  dorm: DormIdentity,
  data: BookingMailData & { roomsUrl: string },
) {
  return renderMail(dorm, {
    subject: `การจองห้อง ${data.roomNumber} หมดเวลาแล้ว`,
    blocks: [
      {
        kind: 'text',
        text: 'การจองนี้ไม่ได้รับการยืนยันจากหอพักภายในเวลาที่กันห้องไว้ จึงหมดอายุแล้ว ถ้ายังสนใจ จองใหม่ได้หากห้องยังว่าง',
      },
      bookingFacts(data),
      { kind: 'link', label: OTHER_ROOMS, url: data.roomsUrl },
    ],
    notice: NOTICE_CONTACT,
  });
}
