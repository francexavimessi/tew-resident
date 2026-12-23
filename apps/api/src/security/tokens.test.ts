import { describe, expect, it } from 'vitest';

import {
  createToken,
  createVerificationCode,
  hashToken,
  hashVerificationCode,
  hmacHex,
  safeEqual,
} from './tokens';

const KEY = 'unit-test-key-a-0123456789-0123456789';
const OTHER_KEY = 'unit-test-key-b-0123456789-0123456789';

describe('tokens', () => {
  it('creates 32 random bytes as base64url, with the SHA-256 the database stores', () => {
    const { token, hash } = createToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hash);
    expect(createToken().token).not.toBe(token);
  });

  it('creates 6-digit codes, leading zeros included', () => {
    const codes = Array.from({ length: 2000 }, createVerificationCode);
    expect(codes.every((code) => /^\d{6}$/.test(code))).toBe(true);
    expect(codes.some((code) => code.startsWith('0'))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(1900);
  });

  it('gives the same code another HMAC with another key or for another request', () => {
    const hash = hashVerificationCode(KEY, 'request-1', '123456');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashVerificationCode(KEY, 'request-1', '123456')).toBe(hash);
    expect(hashVerificationCode(OTHER_KEY, 'request-1', '123456')).not.toBe(hash);
    expect(hashVerificationCode(KEY, 'request-2', '123456')).not.toBe(hash);
  });

  it('separates the uses of one key', () => {
    expect(hmacHex(KEY, 'rate:email', 'a')).not.toBe(hmacHex(KEY, 'rate:ip', 'a'));
    // The purpose and the value cannot run into each other.
    expect(hmacHex(KEY, 'ab', 'c')).not.toBe(hmacHex(KEY, 'a', 'bc'));
  });

  it('compares hashes, of any length, without throwing', () => {
    const { hash } = createToken();
    expect(safeEqual(hash, hash)).toBe(true);
    expect(safeEqual(hash, createToken().hash)).toBe(false);
    expect(safeEqual(hash, '')).toBe(false);
    expect(safeEqual(hash, `${hash}0`)).toBe(false);
  });
});
