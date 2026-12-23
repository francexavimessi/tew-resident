import type * as Argon2 from '@node-rs/argon2';
import { verify } from '@node-rs/argon2';
import { MIN_ADMIN_PASSWORD_LENGTH } from '@tew-resident/shared/schemas/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { hashPassword, verifyPassword } from './password';

// The real argon2, with calls counted.
vi.mock('@node-rs/argon2', async (importOriginal) => {
  const actual = await importOriginal<typeof Argon2>();
  return { ...actual, verify: vi.fn(actual.verify) };
});

// Test values only; never a real credential.
const PASSWORD = 'test-only-correct-horse-battery';

describe('hashPassword', () => {
  it('uses argon2id with m=19456 KiB, t=2, p=1 (plan A1)', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(hash).not.toContain(PASSWORD);
  });

  it('salts every hash, so the same password never hashes the same twice', async () => {
    expect(await hashPassword(PASSWORD)).not.toBe(await hashPassword(PASSWORD));
  });

  it('refuses an empty password', async () => {
    await expect(hashPassword('')).rejects.toThrow();
  });
});

describe('verifyPassword', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(await verifyPassword(hash, PASSWORD)).toBe(true);
    expect(await verifyPassword(hash, `${PASSWORD}x`)).toBe(false);
    expect(await verifyPassword(hash, PASSWORD.toUpperCase())).toBe(false);
    expect(await verifyPassword(hash, '')).toBe(false);
  });

  it('is false for an account without a password and for a malformed hash', async () => {
    expect(await verifyPassword(null, PASSWORD)).toBe(false);
    expect(await verifyPassword('not-a-hash', PASSWORD)).toBe(false);
    expect(await verifyPassword('', PASSWORD)).toBe(false);
  });
});

describe('verifyPassword takes as long for an account it cannot check (T17)', () => {
  beforeEach(() => {
    vi.mocked(verify).mockClear();
  });

  it.each([
    ['no hash', null, PASSWORD],
    ['an empty hash', '', PASSWORD],
    ['no hash and an empty password', null, ''],
  ])('%s: runs one full argon2id verification and is false', async (_case, hash, password) => {
    expect(await verifyPassword(hash, password)).toBe(false);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(verify).mock.calls[0]?.[0]).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    // It really ran: a hash argon2 cannot read would have been rejected at once.
    await expect(vi.mocked(verify).mock.results[0]?.value).resolves.toBe(false);
  });

  it('an empty password on an account with a hash: the same', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(await verifyPassword(hash, '')).toBe(false);
    expect(verify).toHaveBeenCalledTimes(1);
    await expect(vi.mocked(verify).mock.results[0]?.value).resolves.toBe(false);
  });

  it('a hash that cannot be read: also runs the full verification', async () => {
    expect(await verifyPassword('not-a-hash', PASSWORD)).toBe(false);
    expect(verify).toHaveBeenCalledTimes(2);
    await expect(vi.mocked(verify).mock.results[1]?.value).resolves.toBe(false);
  });
});

it('asks admins for at least 12 characters (R7)', () => {
  expect(MIN_ADMIN_PASSWORD_LENGTH).toBe(12);
});
