import { OTHER_ROOMS } from './booking-facts';
import { type DormIdentity, NOTICE_CONTACT, renderMail } from './layout';
import { visitFacts, type VisitMailData } from './visit-facts';

export function visitCancelledMail(
  dorm: DormIdentity,
  data: VisitMailData & { byBooker: boolean; reason: string | null; roomsUrl: string },
) {
  return renderMail(dorm, {
    subject: 'ยกเลิกนัดดูห้องแล้ว',
    blocks: [
      {
        kind: 'text',
        text: data.byBooker ? 'นัดดูห้องของคุณถูกยกเลิกตามที่คุณขอแล้ว' : 'หอพักยกเลิกนัดดูห้องของคุณแล้ว',
      },
      visitFacts(data, data.reason ? [['เหตุผล', data.reason]] : []),
      { kind: 'link', label: OTHER_ROOMS, url: data.roomsUrl },
    ],
    notice: NOTICE_CONTACT,
  });
}
