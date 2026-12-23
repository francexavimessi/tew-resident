import type { TurnstileAction } from '@tew-resident/shared/schemas/verification';

import { DomainError } from '../http/errors';

/**
 * Tells people from bots, before anything that sends an email to an address somebody typed (AC-50,
 * R17). Call it first in the handler: before the limits, so that bots cannot use up the limit of
 * someone else's email, and never inside a transaction, since it waits for another server.
 */
export interface CaptchaVerifier {
  /**
   * Resolves for a person. Throws CAPTCHA_FAILED, or CAPTCHA_UNAVAILABLE when nobody could tell:
   * without an answer the form stays closed (G27). A token works once, for one form.
   */
  verify(token: string, ip: string, action: TurnstileAction): Promise<void>;
}

export const captchaFailed = () =>
  new DomainError('CAPTCHA_FAILED', 'ยืนยันว่าคุณไม่ใช่บอทไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');

export const captchaUnavailable = () =>
  new DomainError(
    'CAPTCHA_UNAVAILABLE',
    'ระบบตรวจสอบความปลอดภัยไม่ตอบสนอง กรุณาลองใหม่ หรือติดต่อหอพักทางโทรศัพท์หรือ LINE',
  );
