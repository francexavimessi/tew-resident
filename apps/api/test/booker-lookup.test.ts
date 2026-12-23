import { and, eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FAKE_CAPTCHA_TOKEN } from '../src/captcha/fake';
import { emailVerifications, outboxEvents, rateEvents } from '../src/db/schema';
import { createTestApi, type TestApi } from './auth-client';
import { useTestDb } from './db';
import { createBooking, createVisit } from './factories';
import {
  codeIn,
  createTestNotifications,
  refusedByServer,
  type TestNotifications,
  tokenIn,
} from './mail-capture';
import { queriesOf } from './query-log';
import { ageLastRequest, newIp, verificationRow, wrong } from './verification-client';

const t = useTestDb();
let api: TestApi;
let notifications: TestNotifications;

beforeEach(() => {
  api = createTestApi(t.db);
  notifications = createTestNotifications(t.db);
});
afterEach(() => api.app.close());

/** Of the same length, so that not even the size of an answer may differ. */
const KNOWN = 'known@example.test';
const NOBODY = 'knobo@example.test';

const post = (path: string, body?: object, ip = newIp()) =>
  api.request({ method: 'POST', url: `/api/public/${path}`, body, ip });
const lookup = (email: string, ip?: string) =>
  post('booker-lookup', { email, turnstileToken: FAKE_CAPTCHA_TOKEN }, ip);
const idIn = (res: LightMyRequestResponse) =>
  res.json<{ data: { verificationId: string } }>().data.verificationId;
const confirm = (id: string, code: string) => post(`verifications/${id}/confirm`, { code });
const status = (id: string) =>
  api.request({ method: 'GET', url: `/api/public/verifications/${id}/status` });
const isDecoy = async (email: string) =>
  (await verificationRow(t.db, idIn(await lookup(email)))).isDecoy;

/** Everything a client can see of an answer, without what differs between any two requests. */
const visible = (res: LightMyRequestResponse) => ({
  status: res.statusCode,
  headers: Object.fromEntries(
    Object.entries(res.headers).filter(([name]) => name !== 'x-request-id' && name !== 'date'),
  ),
  cookies: res.cookies,
  body: res.body
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>')
    .replace(/"retryAfter":\d+/g, '"retryAfter":<seconds>'),
  hasRetryAfter: 'retry-after' in res.headers,
});

function comparable(res: LightMyRequestResponse) {
  const seen = visible(res);
  if (seen.hasRetryAfter) seen.headers['retry-after'] = '<seconds>';
  return seen;
}

describe('AC-48, R16: an email with bookings and one without look the same', () => {
  /** Every step an outsider can take, with what they see and which queries it runs. */
  async function wholeStory(email: string) {
    const steps: unknown[] = [];
    const step = async (name: string, ask: () => Promise<LightMyRequestResponse>) => {
      const { result, queries } = await queriesOf(ask);
      steps.push({ name, ...comparable(result), queries });
      return result;
    };
    const id = idIn(await step('lookup', () => lookup(email)));
    const guess = (name: string) => step(name, () => confirm(id, '123456'));
    const poll = (name: string) => step(name, () => status(id));
    const resend = (name: string) => step(name, () => post(`verifications/${id}/resend`));

    await poll('status before the email');
    await guess('a guess before the email');
    await guess('another');
    await resend('resend at once');
    await notifications.runOnce();
    await poll('status after the email');
    for (let n = 1; n <= 6; n += 1) await guess(`guess ${n}`);
    await ageLastRequest(t.db, id, 61);
    await resend('resend');
    await guess('locked until the new email');
    await notifications.runOnce();
    await guess('a guess after the new email');
    await t.db
      .update(emailVerifications)
      .set({ codeExpiresAt: sql`now() - interval '1 minute'` })
      .where(eq(emailVerifications.id, id));
    await guess('expired');
    for (let n = 2; n <= 6; n += 1) {
      await ageLastRequest(t.db, id, 61);
      await resend(`resend ${n}`);
    }
    for (let n = 2; n <= 6; n += 1) await step(`lookup ${n}`, () => lookup(email));
    return steps;
  }

  it('answer for answer, header for header, query for query', async () => {
    await createBooking(t.db, { contactEmail: KNOWN });
    // The first request opens connections; those of the story are open already.
    await wholeStory('warmup@example.test');
    const real = await wholeStory(KNOWN);
    const decoy = await wholeStory(NOBODY);
    expect(decoy).toEqual(real);

    const mails = (email: string) => notifications.mail.to(email).length;
    expect(mails(KNOWN)).toBeGreaterThan(0);
    expect(mails(NOBODY)).toBe(0);
    const codes = real.map((step) => /"code":"(\w+)"/.exec((step as { body: string }).body)?.[1]);
    expect(new Set(codes)).toEqual(
      new Set([undefined, 'CODE_INVALID', 'CODE_LOCKED', 'CODE_EXPIRED', 'RATE_LIMITED']),
    );
  });

  it('also after its owner has used the link: nobody else can tell', async () => {
    await createBooking(t.db, { contactEmail: KNOWN });
    const story = async (email: string, afterEmail: (id: string) => Promise<void>) => {
      const id = idIn(await lookup(email));
      await notifications.runOnce();
      await afterEmail(id);
      const seen = [await status(id)];
      for (let n = 0; n < 6; n += 1) seen.push(await confirm(id, '123456'));
      await ageLastRequest(t.db, id, 61);
      seen.push(await post(`verifications/${id}/resend`));
      seen.push(await confirm(id, '123456'));
      await notifications.runOnce();
      seen.push(await confirm(id, '123456'), await status(id));
      return seen.map(comparable);
    };
    const real = await story(KNOWN, async () => {
      const token = tokenIn(notifications.mail.to(KNOWN).at(-1));
      const res = await post('verifications/confirm-link', { token });
      expect(res.json()).toEqual({ data: { outcome: 'EMAIL_VERIFIED' } });
      expect((await post('verifications/confirm-link', { token })).statusCode).toBe(410);
    });
    const decoy = await story(NOBODY, () => Promise.resolve());
    expect(real).toEqual(decoy);
    // The answer to a resend after that: no second email either.
    expect(notifications.mail.to(KNOWN)).toHaveLength(1);
  });

  it('also while the mail server is refusing: the code runs out as a decoy does', async () => {
    await createBooking(t.db, { contactEmail: KNOWN });
    notifications.mail.failWith(refusedByServer());
    const [real, decoy] = [idIn(await lookup(KNOWN)), idIn(await lookup(NOBODY))];
    await notifications.runOnce();
    for (const minutes of [0, 16]) {
      await t.db.update(emailVerifications).set({
        createdAt: sql`now() - make_interval(mins => ${minutes})`,
        codeExpiresAt: sql`CASE WHEN code_hmac IS NULL THEN NULL ELSE now() + make_interval(mins => ${15 - minutes}) END`,
      });
      expect(comparable(await confirm(real, '123456'))).toEqual(
        comparable(await confirm(decoy, '123456')),
      );
    }
    expect((await verificationRow(t.db, real)).codeHmac).toBeNull();
  });
});

describe('what counts as having items (G21)', () => {
  it('bookings and visits of the last 180 days in any letter case, and older active bookings', async () => {
    const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`;
    await createBooking(t.db, { contactEmail: 'Mixed@Example.test', status: 'EXPIRED' });
    await createVisit(t.db, { contactEmail: 'visit@example.test' });
    const old = { status: 'CANCELLED', cancelledBy: 'BOOKER' } as const;
    await createBooking(t.db, {
      ...old,
      contactEmail: 'd179@example.test',
      createdAt: daysAgo(179),
    });
    await createBooking(t.db, {
      ...old,
      contactEmail: 'd181@example.test',
      createdAt: daysAgo(181),
    });
    await createBooking(t.db, {
      status: 'APPROVED',
      contactEmail: 'active@example.test',
      createdAt: daysAgo(181),
    });
    const decoys = {
      mixed: await isDecoy('mixed@example.test'),
      visit: await isDecoy('visit@example.test'),
      d179: await isDecoy('d179@example.test'),
      d181: await isDecoy('d181@example.test'),
      active: await isDecoy('active@example.test'),
      nobody: await isDecoy(NOBODY),
    };
    expect(decoys).toEqual({
      mixed: false,
      visit: false,
      d179: false,
      d181: true,
      active: false,
      nobody: true,
    });
  });
});

describe('AC-12: with the code', () => {
  it('its owner gets an EMAIL session, once', async () => {
    await createBooking(t.db, { contactEmail: KNOWN });
    const id = idIn(await lookup(` ${KNOWN.toUpperCase()} `));
    await notifications.runOnce();
    const code = codeIn(notifications.mail.to(KNOWN)[0]);
    expect((await confirm(id, wrong(code))).statusCode).toBe(400);
    const res = await confirm(id, code);
    expect(res.json()).toEqual({ data: { outcome: 'EMAIL_VERIFIED' } });
    const booker = res.cookies[0]?.value ?? '';
    const session = await api.request({ method: 'GET', url: '/api/booker/session', booker });
    expect(session.json()).toEqual({ data: { maskedEmail: 'kn***@example.test', scope: 'EMAIL' } });

    const again = await confirm(id, code);
    expect(again.statusCode).toBe(400);
    expect(again.cookies).toEqual([]);

    const out = await api.request({ method: 'POST', url: '/api/booker/logout', booker });
    expect(out.json()).toEqual({ data: null });
    expect(out.cookies[0]).toMatchObject({ name: '__Host-tr_booker', value: '' });
    const after = await api.request({ method: 'GET', url: '/api/booker/session', booker });
    expect(after.statusCode).toBe(401);
  });
});

describe('limits of the lookup', () => {
  it('5 an hour from one address, and 5 an hour for one email', async () => {
    const ip = newIp();
    for (let n = 0; n < 5; n += 1) {
      expect((await lookup(`p${n}@example.test`, ip)).statusCode).toBe(202);
    }
    expect((await lookup('p5@example.test', ip)).statusCode).toBe(429);
    for (let n = 0; n < 5; n += 1) expect((await lookup(NOBODY)).statusCode).toBe(202);
    expect((await lookup(NOBODY)).statusCode).toBe(429);
    await t.db.update(rateEvents).set({ createdAt: sql`now() - interval '61 minutes'` });
    expect((await lookup(NOBODY, ip)).statusCode).toBe(202);
  });

  it('a decoy counts towards MAIL_HOURLY_CAP like a real one', async () => {
    await api.app.close();
    api = createTestApi(t.db, { MAIL_HOURLY_CAP: '1' });
    expect((await lookup(NOBODY)).statusCode).toBe(202);
    expect((await lookup('other@example.test')).statusCode).toBe(429);
    expect(
      await t.db.$count(
        outboxEvents,
        and(eq(outboxEvents.type, 'MAIL_CAP_REACHED'), eq(outboxEvents.entity, 'settings')),
      ),
    ).toBe(1);
  });
});
