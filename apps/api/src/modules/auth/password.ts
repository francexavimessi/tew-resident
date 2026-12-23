import { randomInt } from 'node:crypto';

import { type Algorithm, hash, verify } from '@node-rs/argon2';

/**
 * Password hashing (plan A1): argon2id with the OWASP minimum of 19 MiB memory, 2 passes and one
 * lane. The salt is random per hash and stored in the PHC string with the parameters, so a later
 * change of parameters still verifies old hashes. Never log a password or a hash.
 */

/** `Algorithm.Argon2id`. The package's enum is a `const enum`, which isolatedModules cannot read. */
const ARGON2ID = 2 satisfies Algorithm;

export const PASSWORD_HASH_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  if (password === '') throw new Error('Refusing to hash an empty password');
  return hash(password, PASSWORD_HASH_OPTIONS);
}

const base64 = (bytes: number) => Buffer.alloc(bytes).toString('base64').replaceAll('=', '');

/**
 * A readable argon2id hash with the current parameters that no password matches: its salt (16
 * bytes) and its result (32 bytes) are all zeros. Checking against it costs as much as a real check.
 */
const DUMMY_HASH =
  `$argon2id$v=19$m=${PASSWORD_HASH_OPTIONS.memoryCost},t=${PASSWORD_HASH_OPTIONS.timeCost},` +
  `p=${PASSWORD_HASH_OPTIONS.parallelism}$${base64(16)}$${base64(32)}`;

/** Takes as long as checking a password, and is always false. */
async function verifyNothing(password: string): Promise<false> {
  await verify(DUMMY_HASH, password);
  return false;
}

/**
 * True only when `password` matches `passwordHash`. False for an account that has no password
 * yet (NULL), for an empty password and for a hash that cannot be read. Those cases take as long as
 * a wrong password, so the time of a login does not tell which accounts exist (T17): call this
 * with NULL for an unknown email too.
 */
export async function verifyPassword(
  passwordHash: string | null,
  password: string,
): Promise<boolean> {
  if (passwordHash === null || passwordHash === '' || password === '') {
    return verifyNothing(password);
  }
  try {
    return await verify(passwordHash, password);
  } catch {
    return verifyNothing(password);
  }
}

const TEMPORARY_PASSWORD_LENGTH = 12;
/** Without 0 O 1 l I, which people mix up when they read a password aloud. */
const READABLE = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** For an admin to hand over once; the person must change it at the next login (AC-33). */
export const createTemporaryPassword = (): string =>
  Array.from(
    { length: TEMPORARY_PASSWORD_LENGTH },
    () => READABLE[randomInt(READABLE.length)],
  ).join('');
