import { type DormIdentity, renderMail } from './layout';

/**
 * To the dorm's own inbox. Holds the kind of event, room, date and a link only; the booker's name,
 * phone, email and slip stay in the back office (R2).
 */
export function adminNotificationMail(
  dorm: DormIdentity,
  data: { title: string; facts: readonly (readonly [string, string])[]; url: string },
) {
  return renderMail(dorm, {
    subject: data.title,
    blocks: [
      { kind: 'text', text: data.title },
      ...(data.facts.length > 0 ? [{ kind: 'facts', rows: data.facts } as const] : []),
      { kind: 'link', label: 'เปิดในระบบหลังบ้าน', url: data.url },
    ],
    notice: 'อีเมลนี้ส่งอัตโนมัติถึงผู้ดูแลหอพัก',
  });
}
