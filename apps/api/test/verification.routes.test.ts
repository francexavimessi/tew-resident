import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeCaptcha, FAKE_CAPTCHA_TOKEN, type FakeCaptcha } from '../src/captcha/fake';
import { bookerSessions, emailVerifications, outboxEvents, rateEvents } from '../src/db/schema';
import { DomainError } from '../src/http/errors';
import type { VerificationHandler } from '../src/modules/verification/handlers';
import { hashToken } from '../src/security/tokens';
import { createTestApi, type TestApi } from './auth-client';
import { useTestDb } from './db';
import { createBooking } from './factories';
import { BOOKER_EMAIL, createTestVerification, wrong } from './verification-client';

const t = useTestDb();
const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const ok: VerificationHandler = () =>
  Promise.resolve({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID });

let api: TestApi;
let captcha: FakeCaptcha;
let handler: VerificationHandler;
let v: ReturnType<typeof createTestVerification>;

beforeEach(() => {
  captcha = createFakeCaptcha();
  handler = ok;
  const handlers = {
    BOOKING: ((tx, request) => handler(tx, request)) satisfies VerificationHandler,
  };
  api = createTestApi(t.db, {}, { captcha, verificationHandlers: handlers });
  v = createTestVerification(t.db, handlers);
});
afterEach(() => api.app.close());

const post = (path: string, body?: object, options: { ip?: string } = {}) =>
  api.request({ method: 'POST', url: `/api/public/${path}`, body, ...options });
const lookup = (body: object = {}, options: { ip?: string } = {}) =>
  post(
    'booker-lookup',
    { email: BOOKER_EMAIL, turnstileToken: FAKE_CAPTCHA_TOKEN, ...body },
    options,
  );
const codeOf = (res: LightMyRequestResponse) => res.json<{ error: { code: string } }>().error.code;
const statusOf = (id: string) =>
  api.request({ method: 'GET', url: `/api/public/verifications/${id}/status` });

async function nothingHappened() {
  expect(await t.db.$count(emailVerifications)).toBe(0);
  expect(await t.db.$count(outboxEvents)).toBe(0);
  expect(await t.db.$count(rateEvents)).toBe(0);
}

describe('AC-50: the captcha', () => {
  it.each([undefined, '', 'refused-by-the-fake', 5, 'x'.repeat(3000)])(
    'token %# is refused, and nothing is stored, sent or counted',
    async (turnstileToken) => {
      const res = await lookup({ turnstileToken });
      expect(res.statusCode).toBe(400);
      expect(codeOf(res)).toBe('CAPTCHA_FAILED');
      await nothingHappened();
    },
  );

  it('is closed while Cloudflare does not answer', async () => {
    captcha.goDown();
    const res = await lookup();
    expect(res.statusCode).toBe(503);
    expect(codeOf(res)).toBe('CAPTCHA_UNAVAILABLE');
    await nothingHappened();
  });

  it('gets the address of the visitor and the action of the form', async () => {
    expect((await lookup({}, { ip: '198.51.100.7' })).statusCode).toBe(202);
    expect(captcha.calls).toEqual([
      { token: FAKE_CAPTCHA_TOKEN, ip: '198.51.100.7', action: 'lookup' },
    ]);
  });

  it('comes before the limits, so bots cannot use up the limit of someone else', async () => {
    for (let i = 0; i < 8; i += 1) await lookup({ turnstileToken: 'bot' });
    expect((await lookup()).statusCode).toBe(202);
  });
});

describe('POST /api/public/verifications/:id/confirm and confirm-link', () => {
  it('answers with the outcome and one __Host- cookie of a session that is saved', async () => {
    for (const by of ['code', 'link'] as const) {
      const { id, code, token } = await v.requestAndRead();
      const res =
        by === 'code'
          ? await post(`verifications/${id}/confirm`, {
              code: `${code.slice(0, 3)} ${code.slice(3)}`,
            })
          : await post('verifications/confirm-link', { token });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID } });
      expect(res.headers['cache-control']).toBe('no-store');
      const [cookie, ...others] = res.cookies;
      expect(others).toEqual([]);
      expect(cookie).toMatchObject({ name: '__Host-tr_booker', httpOnly: true, maxAge: 7200 });
      const ids = (await t.db.select().from(bookerSessions)).map((row) => row.id);
      expect(ids).toContain(hashToken(cookie?.value ?? ''));
    }
  });

  it('sets no cookie with an error, a refusal of the contact or a failed handler', async () => {
    const { id, code, token } = await v.requestAndRead();
    const confirm = (value: string) => post(`verifications/${id}/confirm`, { code: value });

    const invalid = await confirm(wrong(code));
    expect(invalid.statusCode).toBe(400);
    expect(codeOf(invalid)).toBe('CODE_INVALID');
    expect((await confirm('12')).statusCode).toBe(400);

    handler = () => Promise.reject(new Error('boom'));
    const failed = await confirm(code);
    expect(failed.statusCode).toBe(500);

    handler = () => Promise.reject(new DomainError('CONTACT_BLOCKED', 'กรุณาติดต่อหอพัก'));
    const blocked = await confirm(code);
    expect(blocked.statusCode).toBe(200);
    expect(blocked.json()).toEqual({
      data: { outcome: 'CONTACT_BLOCKED', message: 'กรุณาติดต่อหอพัก' },
    });

    const used = await post('verifications/confirm-link', { token });
    expect(used.statusCode).toBe(410);
    expect(codeOf(used)).toBe('LINK_EXPIRED');
    for (const res of [invalid, failed, blocked, used]) expect(res.cookies).toEqual([]);
    expect(await t.db.$count(bookerSessions)).toBe(0);
  });

  it('a made-up link is 404', async () => {
    for (const token of ['x', 'A'.repeat(43)]) {
      expect((await post('verifications/confirm-link', { token })).statusCode).toBe(404);
    }
  });
});

describe('R15: whoever typed the email of someone else', () => {
  it('sees by waiting that it was confirmed, but gets no session and no personal data', async () => {
    const { id, token } = await v.requestAndRead();
    const before = await statusOf(id);
    expect(before.json()).toEqual({ data: { status: 'PENDING' } });
    await post('verifications/confirm-link', { token });
    const after = await statusOf(id);
    expect(after.json()).toEqual({ data: { status: 'VERIFIED', outcome: 'BOOKING_CREATED' } });
    for (const res of [before, after]) {
      expect(res.statusCode).toBe(200);
      expect(res.cookies).toEqual([]);
      expect(res.body).not.toMatch(/example|SENTINEL/);
    }
  });
});

it('resend answers 202 with the shape of the first answer, or 429 with Retry-After', async () => {
  const first = await lookup();
  const { data } = first.json<{ data: { verificationId: string } }>();
  const early = await post(`verifications/${data.verificationId}/resend`);
  expect(early.statusCode).toBe(429);
  expect(Number(early.headers['retry-after'])).toBeGreaterThan(0);
  await t.db.delete(outboxEvents);
  const again = await post(`verifications/${data.verificationId}/resend`);
  expect(again.statusCode).toBe(202);
  expect(Object.keys(again.json<{ data: object }>().data)).toEqual(Object.keys(data));
  expect(again.cookies).toEqual([]);
});

it('no code, token, email or form data in the log', async () => {
  await createBooking(t.db, { contactEmail: BOOKER_EMAIL });
  await lookup();
  const { id, code, token } = await v.requestAndRead();
  await post(`verifications/${id}/confirm`, { code: wrong(code) });
  handler = (_tx, { payload }) => Promise.reject(Object.assign(new Error('boom'), { payload }));
  await post(`verifications/${id}/confirm`, { code });
  handler = ok;
  const res = await post('verifications/confirm-link', { token });
  const logs = api.logs() + v.logs();
  expect(logs).toContain('boom');
  const secrets = [token, BOOKER_EMAIL, 'SENTINEL', FAKE_CAPTCHA_TOKEN, res.cookies[0]?.value];
  for (const secret of secrets) expect(logs).not.toContain(secret);
  expect(logs).not.toMatch(new RegExp(`"${code}"`));
});
