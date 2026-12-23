import { z } from 'zod';

/** The address syntax browsers accept in `<input type="email">`: no quotes, comments or lists. */
const ADDRESS =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const MAX_ADDRESS_LENGTH = 254;

/**
 * True for exactly one plain address: nothing in it can name a second recipient or add a header.
 * The mailer sends to nothing else.
 */
export function isPlainAddress(text: string): boolean {
  return text.length <= MAX_ADDRESS_LENGTH && ADDRESS.test(text);
}

/**
 * An email as people type it, in the one form the database holds: trimmed and lowercase, so
 * ` A@B.co ` and `a@b.co` are the same person (AC-11). Null when the mailer could not send to it,
 * or when its domain has no dot (`name@localhost`, a typing mistake on a public site).
 */
export function normalizeEmail(typed: string): string | null {
  const address = typed.trim();
  // Checked before lowercasing: some letters outside ASCII become ASCII there (the Kelvin sign).
  if (!isPlainAddress(address) || !/@.+\./.test(address)) return null;
  return address.toLowerCase();
}

const INVALID_EMAIL = 'กรุณากรอกอีเมลให้ถูกต้อง เช่น name@example.com';

/** An email field of a form or request. The output is normalized. */
export const emailSchema = z.string({ error: INVALID_EMAIL }).transform((typed, context) => {
  const email = normalizeEmail(typed);
  if (email !== null) return email;
  context.addIssue({ code: 'custom', message: INVALID_EMAIL });
  return z.NEVER;
});

/**
 * Enough for its owner to recognize the address, and not enough for anyone else to learn it:
 * `so***@example.com`. The number of stars says nothing about the length.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, at > 2 ? 2 : 1)}***${email.slice(at)}`;
}
