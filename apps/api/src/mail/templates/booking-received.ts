import { formatThaiDateTime } from '@tew-resident/shared/dates';

import { bookingFacts, type BookingMailData, MANAGE_BOOKING } from './booking-facts';
import { type DormIdentity, type MailBlock, NOTICE_CONTACT, renderMail } from './layout';

export function bookingReceivedMail(
  dorm: DormIdentity,
  data: BookingMailData & { holdExpiresAt: Date | null; manageUrl: string | null },
) {
  const link: MailBlock[] = data.manageUrl
    ? [
        { kind: 'text', text: 'ดูสถานะ แนบสลิป หรือยกเลิกการจองได้ที่ลิงก์นี้ อย่าส่งลิงก์ให้คนอื่น' },
        { kind: 'link', label: MANAGE_BOOKING, url: data.manageUrl },
      ]
    : [];
  return renderMail(dorm, {
    subject: `ได้รับคำขอจองห้อง ${data.roomNumber} แล้ว`,
    blocks: [
      { kind: 'text', text: 'เราได้รับคำขอจองของคุณแล้ว และจะส่งอีเมลแจ้งเมื่อหอพักตรวจสอบเสร็จ' },
      bookingFacts(
        data,
        data.holdExpiresAt ? [['กันห้องไว้ถึง', formatThaiDateTime(data.holdExpiresAt)]] : [],
      ),
      ...link,
    ],
    notice: NOTICE_CONTACT,
  });
}
