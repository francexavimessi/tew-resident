import { describe, expect, it } from 'vitest';

import { emailSchema, isPlainAddress, maskEmail, normalizeEmail } from './email';

describe('normalizeEmail', () => {
  it.each([
    [' A@B.co ', 'a@b.co'],
    ['Somchai.J+dorm@Example.COM', 'somchai.j+dorm@example.com'],
    ['\tname@example.com\n', 'name@example.com'],
  ])('%j → %s', (typed, expected) => {
    expect(normalizeEmail(typed)).toBe(expected);
  });

  it.each([
    ['empty', ''],
    ['no @', 'example.com'],
    ['no domain ending', 'admin@localhost'],
    ['two addresses', 'a@b.co,c@d.co'],
    ['a second recipient after a space', 'a@b.co c@d.co'],
    ['a display name', 'Name <a@b.co>'],
    ['a header injection', 'a@b.co\r\nBcc: c@d.co'],
    ['a quoted local part', '"a b"@c.co'],
    ['Thai letters', 'สมชาย@example.com'],
    ['a letter that becomes ASCII in lowercase (Kelvin sign)', '\u212Aim@example.com'],
    ['a NUL character', 'a\0@b.co'],
    ['a local part over 64 characters', `${'a'.repeat(65)}@b.co`],
    ['over 254 characters', `a@${'b.'.repeat(130)}co`],
  ])('refuses what the mailer cannot send to: %s', (_case, typed) => {
    expect(normalizeEmail(typed)).toBeNull();
  });
});

describe('emailSchema', () => {
  it('returns the normalized address', () => {
    expect(emailSchema.parse(' A@B.co ')).toBe('a@b.co');
  });

  it.each([['not an email'], [undefined], [42]])('explains in Thai what is wrong: %j', (value) => {
    expect(emailSchema.safeParse(value).error?.issues[0]?.message).toMatch(/อีเมล/);
  });
});

it('isPlainAddress is about one address as it is, without trimming', () => {
  expect(isPlainAddress('a@b.co')).toBe(true);
  expect(isPlainAddress(' a@b.co')).toBe(false);
});

it.each([
  ['somchai@example.com', 'so***@example.com'],
  ['abc@example.com', 'ab***@example.com'],
  ['ab@example.com', 'a***@example.com'],
  ['a@example.com', 'a***@example.com'],
])('maskEmail(%s) is %s', (email, masked) => {
  expect(maskEmail(email)).toBe(masked);
});
