import { SET_PASSWORD_HOURS } from '@tew-resident/shared/booking-rules';

import { type DormIdentity, NOTICE_CONTACT, renderMail } from './layout';

export function setPasswordMail(dorm: DormIdentity, data: { url: string }) {
  return renderMail(dorm, {
    subject: 'ตั้งรหัสผ่านบัญชีผู้พักอาศัย',
    blocks: [
      { kind: 'text', text: 'บัญชีผู้พักอาศัยของคุณพร้อมแล้ว ตั้งรหัสผ่านเพื่อเข้าสู่ระบบด้วยอีเมลนี้' },
      { kind: 'link', label: 'ตั้งรหัสผ่าน', url: data.url },
      { kind: 'text', text: `ลิงก์ใช้ได้ครั้งเดียวภายใน ${SET_PASSWORD_HOURS} ชั่วโมง` },
    ],
    notice: NOTICE_CONTACT,
  });
}
