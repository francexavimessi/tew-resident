import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import { VERIFICATION_CODE_LENGTH } from '@tew-resident/shared/booking-rules';

/**
 * Secrets given to people: session cookies, links in emails and verification codes. The database
 * stores only what the functions named hash or hmac return: 64 lowercase hex characters (plan A3).
 */

const TOKEN_BYTES = 32;

export interface NewToken {
  /** For the cookie or the link. Never store or log it. */
  token: string;
  /** For the database. */
  hash: string;
}

export function createToken(): NewToken {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  return { token, hash: hashToken(token) };
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Whether a value could be a token from `createToken`: anything else needs no lookup. */
export const isToken = (value: string): boolean => TOKEN.test(value);

/** SHA-256. Enough for random tokens, which cannot be guessed; codes and emails need an HMAC. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * HMAC-SHA256 of a guessable value (a code, an email, an IP address) with AUTH_HMAC_KEY, so a
 * leaked database cannot be searched offline. `purpose` separates the uses of the one key: the same
 * value has unrelated HMACs under `rate:email` and `rate:ip`.
 */
export function hmacHex(key: string, purpose: string, value: string): string {
  return createHmac('sha256', key)
    .update(JSON.stringify([purpose, value]))
    .digest('hex');
}

/** Six random digits, leading zeros included. */
export function createVerificationCode(): string {
  return String(randomInt(10 ** VERIFICATION_CODE_LENGTH)).padStart(VERIFICATION_CODE_LENGTH, '0');
}

/** `email_verifications.code_hmac`. Bound to the request, so equal codes do not look equal. */
export function hashVerificationCode(key: string, verificationId: string, code: string): string {
  return hmacHex(key, `verification-code:${verificationId}`, code);
}

/** Compares two hashes in constant time. */
export function safeEqual(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}
