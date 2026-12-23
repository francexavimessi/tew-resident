import { describe, expect, it } from 'vitest';

import { maskPhone, normalizePhone, phoneSchema } from './phone';

describe('normalizePhone', () => {
  it.each(['0812345678', '081-234-5678', ' 081 234 5678 ', '08-1234-5678\n'])(
    '%j is 0812345678',
    (typed) => {
      expect(normalizePhone(typed)).toBe('0812345678');
    },
  );

  it.each([
    '',
    '081234567',
    '08123456789',
    '1812345678',
    '+66812345678',
    '081234567a',
    '๐๘๑๒๓๔๕๖๗๘',
  ])('refuses %j', (typed) => {
    expect(normalizePhone(typed)).toBeNull();
  });
});

it('phoneSchema returns the normalized number, or explains in Thai', () => {
  expect(phoneSchema.parse('081-234 5678')).toBe('0812345678');
  for (const typed of ['1234', undefined, 812345678]) {
    expect(phoneSchema.safeParse(typed).error?.issues[0]?.message).toMatch(/เบอร์/);
  }
});

it('maskPhone shows the ends only', () => {
  expect(maskPhone('0812345678')).toBe('08x-xxx-5678');
});
