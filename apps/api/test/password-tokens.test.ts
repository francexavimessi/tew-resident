import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { outboxEvents, passwordTokens, rateEvents, sessions, users } from '../src/db/schema';
import { issueSetPassword } from '../src/modules/auth/password-tokens';
import { createToken } from '../src/security/tokens';
import {
  createTestApi,
  sessionToken,
  TEST_PASSWORD,
  type TestApi,
  testPasswordHash,
} from './auth-client';
import { useTestDb } from './db';
import { createAdmin, createUser, type User } from './factories';
import { createTestNotifications, type TestNotifications, tokenIn } from './mail-capture';

const t = useTestDb();
let api: TestApi;
let notifications: TestNotifications;

beforeEach(() => {
  api = createTestApi(t.db);
  notifications = createTestNotifications(t.db);
});
afterEach(() => api.app.close());

const NEW_PASSWORD = 'brand-new-password';

const newResident = async (overrides: Parameters<typeof createUser>[1] = {}) =>
  createUser(t.db, { passwordHash: await testPasswordHash(), ...overrides });

const requestReset = (email: string, ip?: string) =>
  api.request({ method: 'POST', url: '/api/auth/password-reset/request', body: { email }, ip });
const consume = (token: string, password = NEW_PASSWORD) =>
  api.request({ method: 'POST', url: '/api/auth/password-token', body: { token, password } });
const me = (session: string) => api.request({ method: 'GET', url: '/api/auth/me', session });
const login = (email: string, password: string) =>
  api.request({ method: 'POST', url: '/api/auth/login', body: { email, password } });

async function setLinkFor(user: User): Promise<string> {
  await t.db.transaction((tx) => issueSetPassword(tx, user.id));
  await notifications.runOnce();
  return tokenIn(notifications.mail.to(user.email).at(-1));
}

async function resetLinkFor(user: User): Promise<string> {
  await requestReset(user.email);
  await notifications.runOnce();
  return tokenIn(notifications.mail.to(user.email).at(-1));
}

const age = (hours: number) =>
  t.db.execute(sql`
    UPDATE password_tokens SET created_at = created_at - make_interval(hours => ${hours}),
                               expires_at = expires_at - make_interval(hours => ${hours})`);

const expectExpired = (res: Awaited<ReturnType<typeof consume>>) => {
  expect(res.statusCode).toBe(410);
  expect(res.json()).toMatchObject({ error: { code: 'LINK_EXPIRED' } });
  expect(res.headers['set-cookie']).toBeUndefined();
};

describe('AC-15: link to set the first password', () => {
  it('works once within 72 hours and signs the person in', async () => {
    const user = await createUser(t.db);
    const token = await setLinkFor(user);
    await age(71);

    const res = await consume(token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ data: { id: user.id, role: 'RESIDENT' } });
    expect((await me(sessionToken(res))).statusCode).toBe(200);
    const [saved] = await t.db.select().from(users);
    expect(saved?.passwordHash).toMatch(/^\$argon2id\$/);
    expect((await login(user.email, NEW_PASSWORD)).statusCode).toBe(200);

    expectExpired(await consume(token, 'another-password'));
    expect((await login(user.email, 'another-password')).statusCode).toBe(401);
  });

  it('is 410 LINK_EXPIRED in hour 73', async () => {
    const token = await setLinkFor(await createUser(t.db));
    await age(73);
    expectExpired(await consume(token));
    expect(await t.db.$count(sessions)).toBe(0);
  });
});

describe('AC-33: reset by email', () => {
  it('sends one email to an account, ends its sessions and accepts only the new password', async () => {
    const user = await newResident();
    const before = await api.login(user.email);
    const res = await requestReset(user.email.toUpperCase());
    expect(res.statusCode).toBe(202);
    await notifications.runOnce();
    expect(notifications.mail.to(user.email)).toHaveLength(1);
    expect(notifications.mail.to(user.email)[0]?.text).toContain('/reset-password#token=');

    const token = tokenIn(notifications.mail.to(user.email)[0]);
    const done = await consume(token);
    expect(done.statusCode).toBe(200);
    expect((await me(before)).statusCode).toBe(401);
    expect((await me(sessionToken(done))).statusCode).toBe(200);
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login(user.email, NEW_PASSWORD)).statusCode).toBe(200);
    expectExpired(await consume(token));
  });

  it('is 410 after 30 minutes', async () => {
    const token = await resetLinkFor(await newResident());
    await t.db.execute(sql`UPDATE password_tokens SET expires_at = expires_at - interval '31 min'`);
    expectExpired(await consume(token));
  });

  it('R16: answers the same for an unknown or closed account, without an email', async () => {
    const active = await newResident();
    const closed = await newResident({ isActive: false });
    const queries: string[] = [];
    const answers = [];
    for (const email of [active.email, closed.email, 'nobody@example.test']) {
      let count = 0;
      const onAcquire = (client: { query: unknown }) => {
        const original = client.query as (...args: unknown[]) => unknown;
        client.query = (...args: unknown[]) => {
          count += 1;
          return original.apply(client, args);
        };
        t.pool.once('release', () => {
          client.query = original;
        });
      };
      t.pool.on('acquire', onAcquire);
      const res = await requestReset(email);
      t.pool.off('acquire', onAcquire);
      queries.push(String(count));
      const headers = Object.keys(res.headers).sort();
      answers.push({ status: res.statusCode, body: res.body, headers });
    }
    expect(answers[0]?.status).toBe(202);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // The same database work, so the time does not tell either.
    expect(Number(queries[0])).toBeGreaterThan(0);
    expect(new Set(queries).size).toBe(1);

    await notifications.runOnce();
    expect(notifications.mail.messages.map(({ to }) => to)).toEqual([active.email]);
  });

  it('records the event with ids only', async () => {
    const user = await newResident();
    await requestReset(user.email);
    expect(await t.db.select().from(outboxEvents)).toMatchObject([
      { type: 'PASSWORD_RESET_REQUESTED', entity: 'user', entityId: user.id, actorUserId: null },
    ]);
  });

  it('still answers 202 when no SMTP server is set (development)', async () => {
    const user = await newResident();
    const offline = createTestNotifications(t.db, { mailer: null });
    expect((await requestReset(user.email)).statusCode).toBe(202);
    expect(await offline.runOnce()).toMatchObject({ skipped: 1, failed: 0 });
  });

  it.each([true, false])(
    'allows 3 requests per email in an hour (account exists: %s)',
    async (exists) => {
      const email = exists ? (await newResident()).email : 'nobody@example.test';
      for (let i = 0; i < 3; i += 1) {
        expect((await requestReset(email, `203.0.113.${i}`)).statusCode).toBe(202);
      }
      const res = await requestReset(email, '203.0.113.9');
      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({
        error: { code: 'RATE_LIMITED', retryAfter: expect.any(Number) },
      });
      expect(await t.db.$count(outboxEvents)).toBe(exists ? 3 : 0);
    },
  );

  it('allows 10 requests per address in an hour, also when they arrive at once', async () => {
    const results = await Promise.all(
      Array.from({ length: 13 }, (_, i) => requestReset(`someone${i}@example.test`)),
    );
    expect(results.filter(({ statusCode }) => statusCode === 202)).toHaveLength(10);
    expect(results.filter(({ statusCode }) => statusCode === 429)).toHaveLength(3);
  });

  it('lets the owner of a locked-out email back in at once', async () => {
    const user = await newResident();
    for (let i = 0; i < 5; i += 1) await login(user.email, 'guess');
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(429);

    expect((await consume(await resetLinkFor(user))).statusCode).toBe(200);
    expect((await login(user.email, NEW_PASSWORD)).statusCode).toBe(200);
    // The failures still count against the address they came from.
    expect(await t.db.$count(rateEvents, eq(rateEvents.kind, 'LOGIN_FAIL'))).toBe(5);
  });
});

describe('using a link', () => {
  it('of two requests with the same token at the same moment, one wins', async () => {
    const user = await newResident();
    const token = await resetLinkFor(user);
    const passwords = Array.from({ length: 4 }, (_, i) => `parallel-password-${i}`);
    const results = await Promise.all(passwords.map((password) => consume(token, password)));
    expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([200, 410, 410, 410]);
    expect(await t.db.$count(sessions)).toBe(1);
    const winner = passwords[results.findIndex(({ statusCode }) => statusCode === 200)] ?? '';
    expect((await login(user.email, winner)).statusCode).toBe(200);
  });

  it('two different links of one account at the same moment: one wins, no deadlock', async () => {
    const user = await newResident();
    const tokens = [await resetLinkFor(user), await resetLinkFor(user)];
    const results = await Promise.all(tokens.map((token) => consume(token)));
    expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([200, 410]);
  });

  it('ends the other links of that person, and only theirs', async () => {
    const [user, other] = [await newResident(), await newResident()];
    const [first, second] = [await setLinkFor(user), await resetLinkFor(user)];
    const unrelated = await resetLinkFor(other);
    expect((await consume(second)).statusCode).toBe(200);
    expectExpired(await consume(first));
    expect((await consume(unrelated)).statusCode).toBe(200);
  });

  it('refuses a closed account', async () => {
    const user = await newResident();
    const token = await resetLinkFor(user);
    await t.db.update(users).set({ isActive: false });
    expectExpired(await consume(token));
    const [saved] = await t.db.select().from(users);
    expect(saved?.passwordHash).toBe(user.passwordHash);
  });

  it('checks the password before using up the link: 8 characters, 12 for an ADMIN', async () => {
    const admin = await createAdmin(t.db);
    const token = await resetLinkFor(admin);
    expect((await consume(token, '1234567')).statusCode).toBe(400);
    const res = await consume(token, '12345678901');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { fields: { password: 'รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร' } },
    });
    expect((await consume(token, '123456789012')).statusCode).toBe(200);
  });

  it('clears must_change_password', async () => {
    const user = await newResident({ mustChangePassword: true });
    expect((await consume(await resetLinkFor(user))).json()).toMatchObject({
      data: { mustChangePassword: false },
    });
  });

  it.each([
    ['made up', createToken().token],
    ['too long', 'x'.repeat(300)],
    ['odd', 'ก\0😀'],
  ])('an unknown token is 404: %s', async (_case, token) => {
    expect((await consume(token)).statusCode).toBe(404);
  });
});

it('keeps emails, tokens and passwords out of the log and the token out of the database', async () => {
  const user = await newResident({ email: 'reset-sentinel@example.test' });
  const token = await resetLinkFor(user);
  await consume(token);
  await consume(token);
  const stored = JSON.stringify([
    await t.db.select().from(passwordTokens),
    await t.db.select().from(outboxEvents),
  ]);
  expect(stored).not.toContain(token);
  for (const secret of ['reset-sentinel', token, NEW_PASSWORD]) {
    expect(api.logs()).not.toContain(secret);
  }
});
