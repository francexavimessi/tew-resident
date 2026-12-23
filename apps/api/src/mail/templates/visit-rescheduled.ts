import { formatThaiDateTime } from '@tew-resident/shared/dates';

import { type DormIdentity, type MailBlock, NOTICE_CONTACT, renderMail } from './layout';
import { MANAGE_VISIT, visitFacts, type VisitMailData } from './visit-facts';

export function visitRescheduledMail(
  dorm: DormIdentity,
  data: VisitMailData & { previousStartsAt: Date | null; manageUrl: string | null },
) {
  const link: MailBlock[] = data.manageUrl
    ? [{ kind: 'link', label: MANAGE_VISIT, url: data.manageUrl }]
    : [];
  return renderMail(dorm, {
    subject: 'เลื่อนนัดดูห้อง',
    blocks: [
      { kind: 'text', text: 'หอพักเลื่อนนัดดูห้องของคุณเป็นวันและเวลาใหม่ตามนี้' },
      visitFacts(
        data,
        data.previousStartsAt ? [['เวลาเดิม', formatThaiDateTime(data.previousStartsAt)]] : [],
      ),
      { kind: 'text', text: 'ถ้าไม่สะดวกตามเวลาใหม่ ยกเลิกนัดหรือติดต่อหอพักได้' },
      ...link,
    ],
    notice: NOTICE_CONTACT,
  });
}
