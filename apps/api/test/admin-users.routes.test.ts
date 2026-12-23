import type { User, UsersPage } from '@tew-resident/shared/schemas/users';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { outboxEvents, passwordTokens, users } from '../src/db/schema';
import { createToken } from '../src/security/tokens';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { sessionToken, TEST_PASSWORD, testPasswordHash } from './auth-client';
import { useTestDb } from './db';
import {
  createAdmin,
  createRoom,
  createTenancy,
  createUser,
  type User as UserRow,
} from './factories';
import { assertInvariants } from './invariants';

const t = useTestDb();
const client = useAdminApi(t);

const URL = '/api/admin/users';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const change = (id: string, body: object) => client.send('PATCH', `${URL}/${id}`, body);
const reset = (id: string) => client.send('POST', `${URL}/${id}/reset-password`);
const me = async (session: string) =>
  (await client.api.request({ method: 'GET', url: '/api/auth/me', session })).statusCode;
const login = (email: string, password: string) =>
  client.api.request({ method: 'POST', url: '/api/auth/login', body: { email, password } });

/** An account with a password, a session and an emailed link that was not used yet. */
async function createAccount(overrides: Partial<UserRow> = {}) {
  const user = await createUser(t.db, { passwordHash: await testPasswordHash(), ...overrides });
  await t.db.insert(passwordTokens).values({
    userId: user.id,
    purpose: 'RESET',
    tokenHash: createToken().hash,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });
  const openLinks = async () => {
    const links = await t.db
      .select({ usedAt: passwordTokens.usedAt })
      .from(passwordTokens)
      .where(eq(passwordTokens.userId, user.id));
    return links.filter(({ usedAt }) => usedAt === null).length;
  };
  return { user, session: await signIn(t.db, user), openLinks };
}

describe('GET /api/admin/users', () => {
  const find = async (query: string) => client.ok<UsersPage>('GET', `${URL}?${query}`);
  const names = async (query: string) => (await find(query)).items.map((user) => user.fullName);

  it('finds part of a name, email or phone number, literally, and filters by role', async () => {
    await createUser(t.db, { fullName: 'สมหญิง ใจดี', email: 'somying@example.test' });
    await createUser(t.db, { fullName: 'Anan_100%', phone: '0812345678' });
    expect(await names('q=ใจ')).toEqual(['สมหญิง ใจดี']);
    expect(await names('q=SOMYING')).toEqual(['สมหญิง ใจดี']);
    expect(await names('q=081-234')).toEqual(['Anan_100%']);
    expect(await names(`q=${encodeURIComponent('0%')}`)).toEqual(['Anan_100%']);
    expect(await names('q=_')).toEqual(['Anan_100%']);
    expect(await names('q=&role=RESIDENT')).toEqual(['Anan_100%', 'สมหญิง ใจดี']);
    expect((await find('role=ADMIN')).items.map(({ id }) => id)).toEqual([client.admin.id]);
    expect(errorOf(await client.send('GET', `${URL}?role=OWNER`))).toEqual(invalid('role'));
  });

  it('shows the state of each account and never the password hash', async () => {
    const { id } = await createUser(t.db, { fullName: 'ผู้เช่า', isActive: true });
    const { id: roomId } = await createRoom(t.db, { number: '301' });
    await createTenancy(t.db, { userId: id, roomId });
    const { items } = await find('q=ผู้เช่า');
    expect(items).toEqual([
      {
        id,
        fullName: 'ผู้เช่า',
        email: expect.any(String),
        phone: null,
        role: 'RESIDENT',
        isActive: true,
        hasPassword: false,
        mustChangePassword: false,
        roomNumber: '301',
      },
    ]);
  });

  it('pages in a stable order', async () => {
    for (let n = 0; n < 5; n += 1) await createUser(t.db, { fullName: 'ชื่อซ้ำ' });
    const pages = await Promise.all(
      [1, 2, 3, 4].map((page) => find(`role=RESIDENT&pageSize=2&page=${page}`)),
    );
    const ids = pages.flatMap(({ items }) => items.map(({ id }) => id));
    expect(new Set(ids).size).toBe(5);
    expect(pages.map(({ items, total }) => [items.length, total])).toEqual([
      [2, 5],
      [2, 5],
      [1, 5],
      [0, 5],
    ]);
    expect(errorOf(await client.send('GET', `${URL}?page=0`))).toEqual(invalid('page'));
  });
});

describe('POST /api/admin/users', () => {
  const NEW = { email: ' New@Example.test', fullName: 'ผู้ดูแลใหม่', password: 'exactly-12-c' };

  it('creates an admin who can sign in', async () => {
    const res = await client.send('POST', URL, NEW);
    expect(res.statusCode).toBe(201);
    const created = res.json<{ data: User }>().data;
    expect(created).toMatchObject({ email: 'new@example.test', role: 'ADMIN', isActive: true });
    expect((await login('new@example.test', NEW.password)).statusCode).toBe(200);
    expect(await client.audit()).toEqual([
      { action: 'USER_CREATED', entity: 'user', entityId: created.id, data: { role: 'ADMIN' } },
    ]);
    expect(client.api.logs()).not.toContain(NEW.password);
  });

  it('refuses 11 characters, and an email that is taken', async () => {
    const short = await client.send('POST', URL, { ...NEW, password: 'only-11-cha' });
    expect(errorOf(short)).toEqual(invalid('password'));
    await createUser(t.db, { email: 'new@example.test' });
    expect(errorOf(await client.send('POST', URL, NEW))).toEqual({
      status: 409,
      code: 'EMAIL_ALREADY_EXISTS',
      fields: ['email'],
    });
    expect(await client.audit()).toEqual([]);
  });
});

describe('PATCH /api/admin/users/:id', () => {
  it('changes name and phone without signing the person out', async () => {
    const { user, session } = await createAccount();
    const res = await change(user.id, { fullName: 'ชื่อใหม่', phone: '081-234-5678' });
    expect(res.json<{ data: User }>().data).toMatchObject({
      fullName: 'ชื่อใหม่',
      phone: '0812345678',
    });
    expect(await me(session)).toBe(200);
    expect(await client.audit()).toEqual([
      {
        action: 'USER_UPDATED',
        entity: 'user',
        entityId: user.id,
        data: { fields: ['fullName', 'phone'] },
      },
    ]);
  });

  it('changes the email: normalized, sessions and links end, the new one signs in', async () => {
    const { user, session, openLinks } = await createAccount();
    const res = await change(user.id, { email: 'Moved@Example.TEST' });
    expect(res.json<{ data: User }>().data.email).toBe('moved@example.test');
    expect(await me(session)).toBe(401);
    expect(await openLinks()).toBe(0);
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login('moved@example.test', TEST_PASSWORD)).statusCode).toBe(200);
    expect(JSON.stringify(await client.audit())).not.toContain('example');
  });

  it('leaves the sessions alone when the email is the same as before', async () => {
    const { user, session, openLinks } = await createAccount();
    expect((await change(user.id, { email: user.email.toUpperCase() })).statusCode).toBe(200);
    expect(await me(session)).toBe(200);
    expect(await openLinks()).toBe(1);
    expect(await client.audit()).toEqual([]);
  });

  it('refuses an email that is taken, and changes nothing', async () => {
    const { user, session } = await createAccount();
    const res = await change(user.id, {
      fullName: 'ชื่อใหม่',
      email: client.admin.email.toUpperCase(),
    });
    expect(errorOf(res)).toEqual({
      status: 409,
      code: 'EMAIL_ALREADY_EXISTS',
      fields: ['email'],
    });
    const [row] = await t.db.select().from(users).where(eq(users.id, user.id));
    expect(row?.fullName).toBe(user.fullName);
    expect(await me(session)).toBe(200);
  });

  it('closes and reopens an account; a closed one looks like a wrong password', async () => {
    const { user, session, openLinks } = await createAccount();
    expect((await change(user.id, { isActive: false })).statusCode).toBe(200);
    expect(await me(session)).toBe(401);
    expect(await openLinks()).toBe(0);
    const closed = await login(user.email, TEST_PASSWORD);
    const wrong = await login(client.admin.email, 'wrong-password');
    expect(closed.statusCode).toBe(401);
    expect(closed.body).toBe(wrong.body);

    await change(user.id, { isActive: true });
    expect(await me(session)).toBe(401);
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(200);
    expect((await client.audit()).map(({ data }) => data)).toEqual([
      { fields: ['isActive'], isActive: false },
      { fields: ['isActive'], isActive: true },
    ]);
  });

  it('does not close the account of someone who still lives here', async () => {
    const { user, session } = await createAccount();
    await createTenancy(t.db, { userId: user.id });
    expect(errorOf(await change(user.id, { isActive: false }))).toMatchObject({
      status: 409,
      code: 'ACTIVE_TENANCY_EXISTS',
    });
    expect(await me(session)).toBe(200);
    await assertInvariants(t.db);
  });

  it('answers 404 for an unknown id', async () => {
    for (const id of [UNKNOWN, 'not-an-id']) {
      expect(errorOf(await change(id, { fullName: 'ก' })).status).toBe(404);
      expect(errorOf(await reset(id)).status).toBe(404);
    }
  });

  it.each<[object, string]>([
    [{}, 'root'],
    [{ role: 'ADMIN' }, 'root'],
    [{ email: 'x' }, 'email'],
    [{ phone: '123' }, 'phone'],
    [{ fullName: ' ' }, 'fullName'],
    [{ isActive: 'no' }, 'isActive'],
  ])('refuses %j', async (body, field) => {
    const { user } = await createAccount();
    expect(errorOf(await change(user.id, body))).toEqual(invalid(field));
  });
});

describe('the own account of an admin', () => {
  it('cannot be closed or reset, not even with another admin around', async () => {
    await createAdmin(t.db);
    const refused = { status: 409, code: 'OWN_ACCOUNT', fields: [] };
    expect(errorOf(await change(client.admin.id, { isActive: false }))).toEqual(refused);
    expect(errorOf(await reset(client.admin.id))).toEqual(refused);
    expect(await me(client.session)).toBe(200);
  });

  it('can get another email: this session goes on, the others end', async () => {
    const elsewhere = await signIn(t.db, client.admin);
    expect((await change(client.admin.id, { email: 'me@example.test' })).statusCode).toBe(200);
    expect(await me(client.session)).toBe(200);
    expect(await me(elsewhere)).toBe(401);
  });
});

describe('the last active admin', () => {
  it('stays when two admins close each other at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const pair = [await createAdmin(t.db), await createAdmin(t.db)] as const;
      const [first, second] = [await signIn(t.db, pair[0]), await signIn(t.db, pair[1])];
      await t.db.update(users).set({ isActive: false }).where(eq(users.id, client.admin.id));
      const close = (session: string, id: string) =>
        client.api.request({
          method: 'PATCH',
          url: `${URL}/${id}`,
          body: { isActive: false },
          session,
        });
      const answers = await Promise.all([close(first, pair[1].id), close(second, pair[0].id)]);
      const statuses = answers.map((res) => res.statusCode).sort();
      expect(statuses[0]).toBe(200);
      // The later one is refused, or was signed out before its request began.
      expect([401, 409]).toContain(statuses[1]);
      const active = await t.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true)));
      expect(active).toHaveLength(1);
      await t.db.update(users).set({ isActive: false }).where(eq(users.role, 'ADMIN'));
    }
  });
});

describe('POST /api/admin/users/:id/reset-password (AC-33)', () => {
  it('replaces the password: the old one, sessions and links end, and it must be changed', async () => {
    const { user, session, openLinks } = await createAccount();
    const res = await reset(user.id);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { temporaryPassword } = res.json<{ data: { temporaryPassword: string } }>().data;
    expect(temporaryPassword).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(await me(session)).toBe(401);
    expect(await openLinks()).toBe(0);
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(401);

    const signedIn = await login(user.email, temporaryPassword);
    expect(signedIn.json()).toMatchObject({ data: { mustChangePassword: true } });
    const profile = await client.api.request({
      method: 'PATCH',
      url: '/api/me/profile',
      body: { fullName: 'ก' },
      session: sessionToken(signedIn),
    });
    expect(errorOf(profile)).toMatchObject({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });

    // Seen once, and kept nowhere.
    const [row] = await t.db.select().from(users).where(eq(users.id, user.id));
    expect(await client.audit()).toEqual([
      { action: 'USER_PASSWORD_RESET', entity: 'user', entityId: user.id, data: null },
    ]);
    const kept = [row, await t.db.select().from(outboxEvents), client.api.logs()];
    expect(JSON.stringify(kept)).not.toContain(temporaryPassword);
  });

  it('is different every time, and the last one counts', async () => {
    const { user } = await createAccount();
    const passwords = [await reset(user.id), await reset(user.id)].map(
      (res) => res.json<{ data: { temporaryPassword: string } }>().data.temporaryPassword,
    );
    expect(passwords[0]).not.toBe(passwords[1]);
    expect((await login(user.email, passwords[0] ?? '')).statusCode).toBe(401);
    expect((await login(user.email, passwords[1] ?? '')).statusCode).toBe(200);
  });

  it('lets in someone whose email was locked by wrong passwords', async () => {
    const { user } = await createAccount();
    for (let n = 0; n < 5; n += 1) await login(user.email, 'wrong-password');
    expect((await login(user.email, TEST_PASSWORD)).statusCode).toBe(429);
    const { temporaryPassword } = (await reset(user.id)).json<{
      data: { temporaryPassword: string };
    }>().data;
    expect((await login(user.email, temporaryPassword)).statusCode).toBe(200);
  });

  it('is refused for a closed account', async () => {
    const { user } = await createAccount({ isActive: false });
    expect(errorOf(await reset(user.id))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
  });
});
