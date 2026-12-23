import { describe, expect, it } from 'vitest';

import {
  changePasswordRequestSchema,
  loginRequestSchema,
  MAX_PASSWORD_LENGTH,
  profileUpdateSchema,
  usePasswordTokenRequestSchema,
} from './auth';

const messages = (result: { error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map(({ message }) => message) ?? [];

describe('auth request schemas', () => {
  it('login normalizes the email and keeps the password exactly as typed', () => {
    expect(loginRequestSchema.parse({ email: ' A@B.co ', password: ' pass word ' })).toEqual({
      email: 'a@b.co',
      password: ' pass word ',
    });
  });

  it('login does not tell the length rule, only that a password is needed', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'x' }).success).toBe(true);
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
  });

  it('a new password has 8 to 200 characters', () => {
    const parse = (password: string) =>
      usePasswordTokenRequestSchema.safeParse({ token: 't', password });
    expect(messages(parse('1234567'))).toEqual(['รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร']);
    expect(parse('12345678').success).toBe(true);
    expect(parse('x'.repeat(MAX_PASSWORD_LENGTH)).success).toBe(true);
    expect(parse('x'.repeat(MAX_PASSWORD_LENGTH + 1)).success).toBe(false);
  });

  it('a changed password must differ from the current one', () => {
    const result = changePasswordRequestSchema.safeParse({
      currentPassword: 'same-password',
      newPassword: 'same-password',
    });
    expect(result.error?.issues[0]?.path).toEqual(['newPassword']);
  });

  it.each([
    [{ phone: '081-234 5678' }, { phone: '0812345678' }],
    [{ phone: '' }, { phone: null }],
    [{ phone: null }, { phone: null }],
    [{ fullName: '  สมชาย ใจดี ' }, { fullName: 'สมชาย ใจดี' }],
    [{ fullName: 'ก', email: 'new@b.co' }, { fullName: 'ก' }],
  ])('profile: %j → %j', (input, expected) => {
    expect(profileUpdateSchema.parse(input)).toEqual(expected);
  });

  it.each([
    [{ fullName: ' ' }],
    [{ fullName: 'a\0b' }],
    [{ fullName: 'x'.repeat(101) }],
    [{ phone: '1234' }],
    [{ phone: '+66812345678' }],
    [{}],
  ])('profile refuses %j', (input) => {
    expect(profileUpdateSchema.safeParse(input).success).toBe(false);
  });

  it('says in Thai what is wrong with a phone number', () => {
    const { error } = profileUpdateSchema.safeParse({ phone: '1234' });
    expect(error?.issues[0]).toMatchObject({
      path: ['phone'],
      message: 'กรุณากรอกเบอร์มือถือ 10 หลัก เช่น 0812345678',
    });
  });
});
