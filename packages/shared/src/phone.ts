import { z } from 'zod';

const MOBILE = /^0[0-9]{9}$/;

/**
 * A Thai mobile number as people type it, in the one form the database holds: `0XXXXXXXXX`.
 * Bookings, visits, accounts, the blocklist and the contact history all compare this form. Null
 * when it is not such a number.
 */
export function normalizePhone(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  return MOBILE.test(digits) ? digits : null;
}

/** For its owner to recognize: `08x-xxx-5678`. `phone` must be normalized. */
export const maskPhone = (phone: string): string => `${phone.slice(0, 2)}x-xxx-${phone.slice(-4)}`;

const INVALID_PHONE = 'กรุณากรอกเบอร์มือถือ 10 หลัก เช่น 0812345678';

/** A phone field of a form or request. The output is normalized. */
export const phoneSchema = z.string({ error: INVALID_PHONE }).transform((typed, context) => {
  const phone = normalizePhone(typed);
  if (phone !== null) return phone;
  context.addIssue({ code: 'custom', message: INVALID_PHONE });
  return z.NEVER;
});
