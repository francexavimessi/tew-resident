import { RESET_PASSWORD_MINUTES } from '@tew-resident/shared/booking-rules';

import { type DormIdentity, NOTICE_IGNORE, renderMail } from './layout';

export function resetPasswordMail(dorm: DormIdentity, data: { url: string }) {
  return renderMail(dorm, {
    subject: 'ตั้งรหัสผ่านใหม่',
    blocks: [
      { kind: 'text', text: 'มีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชีของอีเมลนี้ รหัสผ่านเดิมยังใช้ได้จนกว่าจะตั้งใหม่' },
      { kind: 'link', label: 'ตั้งรหัสผ่านใหม่', url: data.url },
      { kind: 'text', text: `ลิงก์ใช้ได้ครั้งเดียวภายใน ${RESET_PASSWORD_MINUTES} นาที` },
    ],
    notice: NOTICE_IGNORE,
  });
}
