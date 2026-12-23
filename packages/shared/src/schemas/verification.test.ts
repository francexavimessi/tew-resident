import { expect, it } from 'vitest';

import { bookerLookupRequestSchema, confirmCodeRequestSchema } from './verification';

it.each(['123456', '123 456', ' 123-456\n'])('reads the code %j', (code) => {
  expect(confirmCodeRequestSchema.parse({ code })).toEqual({ code: '123456' });
});

it.each(['12345', '1234567', 'abcdef', '', 123456, undefined])('refuses the code %j', (code) => {
  expect(confirmCodeRequestSchema.safeParse({ code }).error?.issues[0]?.message).toMatch(/รหัส/);
});

it.each([undefined, null, 5, 'x'.repeat(2049)])(
  'leaves a bad Turnstile token to the captcha check: %#',
  (turnstileToken) => {
    const body = { email: ' A@B.co ', turnstileToken };
    expect(bookerLookupRequestSchema.parse(body)).toEqual({ email: 'a@b.co', turnstileToken: '' });
  },
);

it('refuses a missing email in Thai', () => {
  expect(bookerLookupRequestSchema.safeParse({}).error?.issues[0]?.message).toMatch(/อีเมล/);
});
