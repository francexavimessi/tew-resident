import { type DormIdentity, type MailBlock, NOTICE_CONTACT, renderMail } from './layout';
import { MANAGE_VISIT, VISIT_HOLDS_NOTHING, visitFacts, type VisitMailData } from './visit-facts';

export function visitReceivedMail(
  dorm: DormIdentity,
  data: VisitMailData & { manageUrl: string | null },
) {
  const link: MailBlock[] = data.manageUrl
    ? [{ kind: 'link', label: MANAGE_VISIT, url: data.manageUrl }]
    : [];
  return renderMail(dorm, {
    subject: 'ได้รับคำขอนัดดูห้องแล้ว',
    blocks: [
      { kind: 'text', text: 'เราได้รับคำขอนัดดูห้องของคุณแล้ว และจะส่งอีเมลแจ้งเมื่อหอพักยืนยันนัด' },
      visitFacts(data),
      { kind: 'text', text: VISIT_HOLDS_NOTHING },
      ...link,
    ],
    notice: NOTICE_CONTACT,
  });
}
