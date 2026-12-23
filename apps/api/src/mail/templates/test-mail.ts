import { type DormIdentity, renderMail } from './layout';

/** To the dorm's own inbox, when an admin tests the email settings. */
export function testMail(dorm: DormIdentity) {
  return renderMail(dorm, {
    subject: 'ทดสอบการส่งอีเมล',
    blocks: [{ kind: 'text', text: 'ระบบส่งอีเมลได้ตามปกติ การแจ้งเตือนของหอพักจะส่งมาที่อีเมลนี้' }],
    notice: 'อีเมลนี้ส่งจากปุ่มทดสอบในหน้าตั้งค่าของระบบหลังบ้าน',
  });
}
