import { type DormIdentity, type MailBlock, NOTICE_CONTACT, renderMail } from './layout';
import { MANAGE_VISIT, VISIT_HOLDS_NOTHING, visitFacts, type VisitMailData } from './visit-facts';

export function visitConfirmedMail(
  dorm: DormIdentity,
  data: VisitMailData & { manageUrl: string | null },
) {
  const link: MailBlock[] = data.manageUrl
    ? [{ kind: 'link', label: MANAGE_VISIT, url: data.manageUrl }]
    : [];
  return renderMail(dorm, {
    subject: 'ยืนยันนัดดูห้องแล้ว',
    blocks: [
      { kind: 'text', text: 'หอพักยืนยันนัดดูห้องของคุณแล้ว พบกันตามวันและเวลานี้' },
      visitFacts(data),
      { kind: 'text', text: VISIT_HOLDS_NOTHING },
      ...link,
    ],
    notice: NOTICE_CONTACT,
  });
}
