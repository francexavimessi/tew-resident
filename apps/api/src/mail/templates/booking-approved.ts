import { bookingFacts, type BookingMailData, MANAGE_BOOKING } from './booking-facts';
import { type DormIdentity, type MailBlock, NOTICE_CONTACT, renderMail } from './layout';

export function bookingApprovedMail(
  dorm: DormIdentity,
  data: BookingMailData & { manageUrl: string | null },
) {
  const link: MailBlock[] = data.manageUrl
    ? [{ kind: 'link', label: MANAGE_BOOKING, url: data.manageUrl }]
    : [];
  return renderMail(dorm, {
    subject: `การจองห้อง ${data.roomNumber} ได้รับอนุมัติแล้ว`,
    blocks: [
      { kind: 'text', text: 'หอพักอนุมัติการจองของคุณแล้ว พบกันในวันที่จะเข้าพัก' },
      bookingFacts(data),
      ...link,
    ],
    notice: NOTICE_CONTACT,
  });
}
