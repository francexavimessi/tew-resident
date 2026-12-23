import {
  VERIFICATION_CODE_MINUTES,
  VERIFICATION_LINK_HOURS,
} from '@tew-resident/shared/booking-rules';

import { type DormIdentity, NOTICE_IGNORE, renderMail } from './layout';

const PURPOSES = {
  BOOKING: 'ใช้รหัสนี้ยืนยันอีเมลเพื่อส่งคำขอจองห้อง การจองจะเกิดขึ้นหลังจากยืนยันแล้วเท่านั้น',
  VISIT: 'ใช้รหัสนี้ยืนยันอีเมลเพื่อนัดดูห้อง นัดจะเกิดขึ้นหลังจากยืนยันแล้วเท่านั้น',
  LOOKUP: 'ใช้รหัสนี้ยืนยันอีเมลเพื่อดูการจองและนัดของคุณ',
};

/**
 * Has nothing the requester typed, not even a name: anyone can enter someone else's address, and
 * the dorm must not deliver their text.
 */
export function verificationMail(
  dorm: DormIdentity,
  data: { code: string; purpose: keyof typeof PURPOSES; verifyUrl: string },
) {
  return renderMail(dorm, {
    subject: `รหัสยืนยัน ${data.code}`,
    blocks: [
      { kind: 'text', text: PURPOSES[data.purpose] },
      { kind: 'code', code: data.code },
      {
        kind: 'text',
        text: `รหัสใช้ได้ ${VERIFICATION_CODE_MINUTES} นาที หรือกดลิงก์ด้านล่างแทนการกรอกรหัส (ใช้ได้ ${VERIFICATION_LINK_HOURS} ชั่วโมง)`,
      },
      { kind: 'link', label: 'ยืนยันอีเมล', url: data.verifyUrl },
    ],
    notice: NOTICE_IGNORE,
  });
}
