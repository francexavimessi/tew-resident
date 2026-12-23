import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { rateEvents, sessions, tenancies, users } from '../src/db/schema';
import * as passwords from '../src/modules/auth/password';
import { hashToken } from '../src/security/tokens';
import {
  createTestApi,
  sessionCookie,
  sessionToken,
  TEST_PASSWORD,
  type TestApi,
  testPasswordHash,
} from './auth-client';
import { useTestDb } from './db';
import { createAdmin, createFile, createRoom, createTenancy, createUser } from './factories';
import { TEST_SITE_URL } from './mail-capture';

const t = useTestDb();
let api: TestApi;

beforeEach(() => {
  api = createTestApi(t.db);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await api.app.close();
});

const INVALID = { code: 'UNAUTHENTICATED', message: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' };

const newResident = async (overrides: Parameters<typeof createUser>[1] = {}) =>
  createUser(t.db, { passwordHash: await testPasswordHash(), ...overrides });
const newAdmin = async (overrides: Parameters<typeof createUser>[1] = {}) =>
  createAdmin(t.db, { passwordHash: await testPasswordHash(), ...overrides });

const login = (email: string, password = TEST_PASSWORD, ip?: string) =>
  api.request({ method: 'POST', url: '/api/auth/login', body: { email, password }, ip });
const me = (session?: string, headers?: Record<string, string | undefined>) =>
  api.request({ method: 'GET', url: '/api/auth/me', session, headers });
const logout = (session?: string) =>
  api.request({ method: 'POST', url: '/api/auth/logout', session });

describe('AC-7: accounts are not open to the public', () => {
  it('has no sign-up: POST /api/auth/register → 404', async () => {
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/register',
      body: { email: 'new@example.test', password: TEST_PASSWORD, fullName: 'x' },
    });
    expect(res.statusCode).toBe(404);
    expect(await t.db.$count(users)).toBe(0);
  });

  it('logs in with the email in any letter case, and out again', async () => {
    const user = await newResident({ email: 'somchai@example.test' });
    const res = await login(' SomChai@Example.TEST ');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      data: {
        id: user.id,
        fullName: user.fullName,
        email: 'somchai@example.test',
        phone: null,
        role: 'RESIDENT',
        mustChangePassword: false,
        isCurrentResident: false,
        residence: null,
      },
    });
    expect(res.headers['cache-control']).toBe('no-store');
    const session = sessionToken(res);
    expect((await me(session)).json()).toEqual(res.json());

    const out = await logout(session);
    expect(out.statusCode).toBe(200);
    expect(sessionCookie(out)).toMatchObject({ value: '', path: '/', secure: true });
    expect(await t.db.$count(sessions)).toBe(0);
    expect((await me(session)).statusCode).toBe(401);
  });

  it('answers the same, after the same work, whatever is wrong', async () => {
    await newResident({ email: 'known@example.test' });
    await newResident({ email: 'closed@example.test', isActive: false });
    await createUser(t.db, { email: 'no-password-yet@example.test' });
    const verify = vi.spyOn(passwords, 'verifyPassword');

    const responses = [
      await login('known@example.test', 'wrong-password'),
      await login('closed@example.test'),
      await login('no-password-yet@example.test'),
      await login('nobody@example.test'),
    ];
    for (const res of responses) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: INVALID });
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    expect(await t.db.$count(sessions)).toBe(0);
    expect(verify).toHaveBeenCalledTimes(4);
    // Every failure counts, for the email and for the address.
    expect(await t.db.$count(rateEvents)).toBe(8);
  });

  it.each([
    [{}],
    [{ email: 'not-an-email', password: 'x' }],
    [{ email: 'a@b.co', password: 'x'.repeat(1000) }],
    [{ email: `${'ก'.repeat(1000)}`, password: '😀' }],
  ])('refuses a malformed body with 400: %j', async (body) => {
    const res = await api.request({ method: 'POST', url: '/api/auth/login', body });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'VALIDATION', fields: expect.anything() } });
  });
});

describe('session cookie', () => {
  it('is __Host-, Secure, HttpOnly and Lax over https; the database has only its hash', async () => {
    const user = await newResident();
    const res = await login(user.email);
    expect(sessionCookie(res)).toMatchObject({
      name: '__Host-tr_session',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
    });
    expect(sessionCookie(res)).not.toHaveProperty('domain');
    const rows = await t.db.select().from(sessions);
    expect(rows.map(({ id }) => id)).toEqual([hashToken(sessionToken(res))]);
  });

  it('is tr_session without Secure over http on this machine', async () => {
    const user = await newResident();
    const headers = { 'x-forwarded-proto': undefined };
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: user.email, password: TEST_PASSWORD },
      headers,
    });
    const cookie = sessionCookie(res);
    expect(cookie).toMatchObject({
      name: 'tr_session',
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
    });
    expect(cookie).not.toHaveProperty('secure');
    const cookieHeader = `tr_session=${cookie?.value}`;
    expect((await me(undefined, { ...headers, cookie: cookieHeader })).statusCode).toBe(200);
    // Over https the unprotected name counts for nothing: a sibling domain could have set it.
    expect((await me(undefined, { cookie: cookieHeader })).statusCode).toBe(401);
  });

  it('ignores X-Forwarded-Proto from a peer that is not the proxy', async () => {
    const user = await newResident();
    const direct = createTestApi(t.db, { TRUSTED_PROXIES: '172.28.0.0/16' });
    const res = await direct.request({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: user.email, password: TEST_PASSWORD },
    });
    expect(sessionCookie(res)?.name).toBe('tr_session');
    await direct.app.close();
  });

  it('is accepted when the web server passes it on over the internal http network', async () => {
    const user = await newResident();
    const session = await api.login(user.email);
    expect((await me(session, { 'x-forwarded-proto': undefined })).statusCode).toBe(200);
  });

  it('is new at every login, even when the browser sends one', async () => {
    const user = await newResident();
    const planted = 'A'.repeat(43);
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: user.email, password: TEST_PASSWORD },
      session: planted,
    });
    expect(sessionToken(res)).not.toBe(planted);
    expect(await api.login(user.email)).not.toBe(sessionToken(res));
    expect((await me(planted)).statusCode).toBe(401);
  });

  it('is not set when the session fails to commit', async () => {
    const user = await newResident();
    await t.pool.query(`
      CREATE FUNCTION refuse_session() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'refused at commit'; END $$;
      CREATE CONSTRAINT TRIGGER refuse_session AFTER INSERT ON sessions
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION refuse_session();
    `);
    try {
      const res = await login(user.email);
      expect(res.statusCode).toBe(500);
      expect(res.headers['set-cookie']).toBeUndefined();
    } finally {
      await t.pool.query('DROP FUNCTION refuse_session CASCADE');
    }
  });

  it.each(['', 'short', 'A'.repeat(43), `${'A'.repeat(42)}%`, 'x'.repeat(5000)])(
    'a made-up cookie is 401: %s',
    async (value) => {
      const res = await me(value);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
      expect(res.headers['cache-control']).toBe('no-store');
    },
  );
});

describe('how long a session lasts', () => {
  const session = async () => (await t.db.select().from(sessions))[0];
  const lifetimeHours = async () => {
    const row = await session();
    return ((row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0)) / 3_600_000;
  };
  const lastSeen = (minutesAgo: number) =>
    t.db.execute(
      sql`UPDATE sessions SET last_seen_at = now() - make_interval(mins => ${minutesAgo}),
                              expires_at = expires_at - make_interval(mins => ${minutesAgo})`,
    );

  it('ADMIN: 12 hours from login, however much it is used', async () => {
    const token = await api.login((await newAdmin()).email);
    expect(await lifetimeHours()).toBeCloseTo(12, 5);
    await lastSeen(11 * 60);
    const before = await session();
    expect((await me(token)).statusCode).toBe(200);
    expect((await session())?.expiresAt).toEqual(before?.expiresAt);

    await t.db.update(sessions).set({ expiresAt: sql`now() - interval '1 second'` });
    expect((await me(token)).statusCode).toBe(401);
  });

  it('RESIDENT: 30 days from the last use, written at most once an hour', async () => {
    const token = await api.login((await newResident()).email);
    expect(await lifetimeHours()).toBeCloseTo(30 * 24, 5);

    await lastSeen(59);
    const recent = await session();
    await me(token);
    await me(token);
    expect(await session()).toEqual(recent);

    await lastSeen(61);
    await Promise.all([me(token), me(token), me(token)]);
    const renewed = await session();
    expect(renewed?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 30 * 24 * 3_600_000 - 60_000);
    expect(renewed?.lastSeenAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    await me(token);
    expect(await session()).toEqual(renewed);
  });

  it('ends at once when the account is closed', async () => {
    const user = await newResident();
    const token = await api.login(user.email);
    await t.db.update(users).set({ isActive: false }).where(eq(users.id, user.id));
    expect((await me(token)).statusCode).toBe(401);
  });
});

describe('GET /api/auth/me: residence', () => {
  it('follows the ACTIVE tenancy on every request', async () => {
    const user = await newResident();
    const room = await createRoom(t.db, { number: '301' });
    const tenancy = await createTenancy(t.db, {
      userId: user.id,
      roomId: room.id,
      startDate: '2027-01-05',
    });
    const token = await api.login(user.email);
    expect((await me(token)).json()).toMatchObject({
      data: { isCurrentResident: true, residence: { roomNumber: '301', startDate: '2027-01-05' } },
    });

    await t.db
      .update(tenancies)
      .set({ status: 'ENDED', endDate: '2027-02-01' })
      .where(eq(tenancies.id, tenancy.id));
    expect((await me(token)).json()).toMatchObject({
      data: { isCurrentResident: false, residence: null },
    });
  });
});

describe('AC-33/R7: failed logins are limited', () => {
  it('the 6th attempt for an email is 429 even with the right password, until the window passes', async () => {
    const admin = await newAdmin();
    for (let i = 0; i < 5; i += 1) {
      expect((await login(admin.email, 'wrong', `203.0.113.${i}`)).statusCode).toBe(401);
    }
    const res = await login(admin.email.toUpperCase());
    expect(res.statusCode).toBe(429);
    const { error } = res.json<{ error: { code: string; message: string; retryAfter: number } }>();
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toMatch(/[ก-๙]/);
    expect(res.headers['retry-after']).toBe(String(error.retryAfter));

    await t.db.update(rateEvents).set({ createdAt: sql`now() - interval '16 minutes'` });
    expect((await login(admin.email)).statusCode).toBe(200);
  });

  it('an email without an account is locked in the same way', async () => {
    const user = await newResident();
    const answers = async (email: string, network: string) => {
      const all = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await login(email, 'wrong', `${network}.${i}`);
        const body = res.json<{ error: { retryAfter?: number } }>();
        delete body.error.retryAfter;
        all.push([res.statusCode, body, Object.keys(res.headers).sort()]);
      }
      return all;
    };
    expect(await answers(user.email, '198.51.100')).toEqual(
      await answers('nobody@example.test', '203.0.113'),
    );
  });

  it('the 21st failure from one address is 429', async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await login(`guess${i}@example.test`, 'wrong')).statusCode).toBe(401);
    }
    expect((await login('guess20@example.test', 'wrong')).statusCode).toBe(429);
    expect((await login('guess20@example.test', 'wrong', '198.51.100.1')).statusCode).toBe(401);
  });

  it('guesses sent all at once do not get past the limit', async () => {
    const user = await newResident();
    const verify = vi.spyOn(passwords, 'verifyPassword');
    const results = await Promise.all(Array.from({ length: 12 }, () => login(user.email, 'wrong')));
    const count = (status: number) => results.filter((r) => r.statusCode === status).length;
    expect([count(401), count(429)]).toEqual([5, 7]);
    expect(verify).toHaveBeenCalledTimes(5);
  });

  it('successful logins do not count, so people behind one address are not locked out', async () => {
    const user = await newResident();
    for (let i = 0; i < 7; i += 1) expect((await login(user.email)).statusCode).toBe(200);
    expect(await t.db.$count(rateEvents)).toBe(0);
  });

  it('does not end the sessions the owner already has', async () => {
    const user = await newResident();
    const token = await api.login(user.email);
    for (let i = 0; i < 6; i += 1) await login(user.email, 'wrong');
    expect((await me(token)).statusCode).toBe(200);
  });
});

describe('a login that races with a change of the account', () => {
  it.each([
    ['the password changed', { passwordHash: 'changed' }],
    ['the account was closed', { isActive: false }],
  ])('opens no session when %s while the password was being checked', async (_case, change) => {
    const user = await newResident();
    const { verifyPassword } = passwords;
    vi.spyOn(passwords, 'verifyPassword').mockImplementation(async (hash, password) => {
      const result = await verifyPassword(hash, password);
      await t.db.update(users).set(change).where(eq(users.id, user.id));
      return result;
    });
    const res = await login(user.email);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: INVALID });
    expect(await t.db.$count(sessions)).toBe(0);
  });
});

describe('origin check (CSRF)', () => {
  it.each([
    ['another site', 'https://evil.example'],
    ['no Origin', undefined],
    ['an opaque origin', 'null'],
    ['the same host on http', 'http://dorm.example.test'],
    ['a longer host', `${TEST_SITE_URL}.evil.example`],
  ])('refuses a POST from %s with 403 and does nothing', async (_case, origin) => {
    const user = await newResident();
    const session = await api.login(user.email);
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/logout',
      session,
      headers: { origin },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect((await me(session)).statusCode).toBe(200);
  });

  it('covers every route of the app, before the handler, and never trusts forwarded hosts', async () => {
    api.app.post('/api/anything', { config: { access: 'PUBLIC' } }, () => ({ data: 'ran' }));
    const post = (headers: Record<string, string | undefined>) =>
      api.request({ method: 'POST', url: '/api/anything', headers });
    expect((await post({})).statusCode).toBe(200);
    expect(
      (await post({ origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' }))
        .statusCode,
    ).toBe(403);
  });

  it('GET needs no Origin', async () => {
    expect((await me(undefined, { origin: undefined })).statusCode).toBe(401);
  });

  it('accepts `pnpm dev`: the browser is on port 3000 and Next passes the request to port 4000', async () => {
    const user = await newResident();
    const dev = createTestApi(t.db, { PUBLIC_SITE_URL: '' });
    const res = await dev.request({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: user.email, password: TEST_PASSWORD },
      headers: {
        host: 'localhost:4000',
        origin: 'http://localhost:3000',
        'x-forwarded-host': 'localhost:3000',
        'x-forwarded-proto': 'http',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(sessionCookie(res)?.name).toBe('tr_session');
    await dev.app.close();
  });
});

describe('must_change_password', () => {
  it('allows only me, password and logout until the password is changed', async () => {
    const user = await newAdmin({ mustChangePassword: true });
    const file = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const session = await api.login(user.email);
    expect((await me(session)).json()).toMatchObject({ data: { mustChangePassword: true } });

    const blocked = [
      await api.request({
        method: 'PATCH',
        url: '/api/me/profile',
        session,
        body: { fullName: 'x' },
      }),
      await api.request({ method: 'GET', url: `/api/files/${file.id}`, session }),
    ];
    for (const res of blocked) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: { code: 'PASSWORD_CHANGE_REQUIRED' } });
    }

    const changed = await api.request({
      method: 'POST',
      url: '/api/me/password',
      session,
      body: { currentPassword: TEST_PASSWORD, newPassword: 'my-own-password-42' },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ data: { mustChangePassword: false } });
    const profile = await api.request({
      method: 'PATCH',
      url: '/api/me/profile',
      session,
      body: { fullName: 'x' },
    });
    expect(profile.statusCode).toBe(200);
  });

  it('logout works while a change is pending', async () => {
    const user = await newResident({ mustChangePassword: true });
    expect((await logout(await api.login(user.email))).statusCode).toBe(200);
  });
});

describe('POST /api/me/password', () => {
  const change = (session: string | undefined, currentPassword: string, newPassword: string) =>
    api.request({
      method: 'POST',
      url: '/api/me/password',
      session,
      body: { currentPassword, newPassword },
    });

  it('sets the new password, keeps this session and ends the others', async () => {
    const user = await newResident();
    const [here, elsewhere] = [await api.login(user.email), await api.login(user.email)];
    expect((await change(here, TEST_PASSWORD, 'new-password')).statusCode).toBe(200);
    expect((await me(here)).statusCode).toBe(200);
    expect((await me(elsewhere)).statusCode).toBe(401);
    expect((await login(user.email)).statusCode).toBe(401);
    expect((await login(user.email, 'new-password')).statusCode).toBe(200);
  });

  it('needs the current password, and limits guesses like the login does', async () => {
    const user = await newResident();
    const session = await api.login(user.email);
    const res = await change(session, 'wrong', 'new-password');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION', fields: { currentPassword: expect.any(String) } },
    });
    for (let i = 0; i < 4; i += 1) await change(session, 'wrong', 'new-password');
    expect((await change(session, TEST_PASSWORD, 'new-password')).statusCode).toBe(429);
  });

  it('asks an ADMIN for 12 characters and a RESIDENT for 8', async () => {
    const admin = await api.login((await newAdmin()).email);
    const refused = await change(admin, TEST_PASSWORD, '12345678901');
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      error: { fields: { newPassword: 'รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร' } },
    });
    expect((await change(admin, TEST_PASSWORD, '123456789012')).statusCode).toBe(200);
    const resident = await api.login((await newResident()).email);
    expect((await change(resident, TEST_PASSWORD, '1234567')).statusCode).toBe(400);
    expect((await change(resident, TEST_PASSWORD, '12345678')).statusCode).toBe(200);
  });

  it('is 401 for a guest, before the body is looked at', async () => {
    expect((await change(undefined, '', '')).statusCode).toBe(401);
  });
});

describe('PATCH /api/me/profile', () => {
  const patch = (session: string | undefined, body: object) =>
    api.request({ method: 'PATCH', url: '/api/me/profile', session, body });

  it('changes the name and phone, never the email or role (G30)', async () => {
    const user = await newResident();
    const session = await api.login(user.email);
    const res = await patch(session, {
      fullName: ' ชื่อใหม่ ',
      phone: '081-234-5678',
      email: 'other@example.test',
      role: 'ADMIN',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      data: { fullName: 'ชื่อใหม่', phone: '0812345678', email: user.email, role: 'RESIDENT' },
    });
    expect((await me(session)).json()).toEqual(res.json());
  });

  it('refuses bad values with a message per field', async () => {
    const session = await api.login((await newResident()).email);
    const res = await patch(session, { fullName: '', phone: '123' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { fields: { fullName: expect.any(String), phone: expect.any(String) } },
    });
  });

  it('is 401 for a guest', async () => {
    expect((await patch(undefined, { fullName: 'x' })).statusCode).toBe(401);
  });
});

describe('GET /api/files/:fileId with an account session', () => {
  it('knows who is asking: 401 for a guest, 404 for someone else', async () => {
    const [owner, other] = [await newResident(), await newResident()];
    const file = await createFile(t.db, { kind: 'PAYMENT_SLIP', ownerUserId: owner.id });
    const open = (session?: string) =>
      api.request({ method: 'GET', url: `/api/files/${file.id}`, session });
    expect((await open()).statusCode).toBe(401);
    expect((await open(await api.login(other.email))).statusCode).toBe(404);
  });
});

it('request.user cannot be read on a route that did not authenticate (T18)', async () => {
  api.app.get('/api/careless', { config: { access: 'PUBLIC' } }, (request) => ({
    data: request.user.id,
  }));
  const session = await api.login((await newResident()).email);
  expect((await api.request({ method: 'GET', url: '/api/careless', session })).statusCode).toBe(
    500,
  );
});

it('logs who made a request by id and role, and nothing secret', async () => {
  const user = await newResident({ email: 'log-sentinel@example.test' });
  await login(user.email, 'wrong-sentinel');
  const session = await api.login(user.email);
  await me(session);
  await logout(session);
  const logs = api.logs();
  for (const secret of [
    'log-sentinel',
    'wrong-sentinel',
    TEST_PASSWORD,
    session,
    hashToken(session),
  ]) {
    expect(logs).not.toContain(secret);
  }
  const completed = logs
    .split('\n')
    .filter((line) => line.includes('request completed') && line.includes(user.id));
  expect(completed).toHaveLength(2);
  expect(completed[0]).toContain('"role":"RESIDENT"');
});
