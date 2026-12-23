import { eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { bookerSessions, bookings } from '../src/db/schema';
import { orNotFound } from '../src/http/errors';
import { ownBookings } from '../src/modules/booker/ownership';
import {
  type BookerGrant,
  clearBookerCookie,
  openBookerSession,
  revokeBookerSession,
  revokeBookerSessionsOf,
  setBookerCookie,
} from '../src/modules/booker/session';
import { hashToken } from '../src/security/tokens';
import { createTestApi, type TestApi } from './auth-client';
import { useTestDb } from './db';
import { createBooking, createVisit } from './factories';

const t = useTestDb();
let api: TestApi;

/** Stand-ins for the routes of T20 and T22. */
beforeEach(() => {
  api = createTestApi(t.db);
  const { app } = api;
  app.post('/test/verify', { config: { access: 'PUBLIC' } }, async (request, reply) => {
    const session = await t.db.transaction((tx) =>
      openBookerSession(tx, request.body as BookerGrant),
    );
    setBookerCookie(request, reply, session);
    return { data: null };
  });
  app.get('/test/session', { config: { access: 'BOOKER' } }, (request) => {
    const { email, scope, bookingId, visitId } = request.booker;
    return { data: { email, scope, bookingId, visitId } };
  });
  app.post('/test/logout', { config: { access: 'BOOKER' } }, async (request, reply) => {
    await revokeBookerSession(t.db, request.booker.sessionId);
    clearBookerCookie(request, reply);
    return { data: null };
  });
  app.get(
    '/test/bookings/:id',
    { config: { access: 'BOOKER' }, schema: { params: z.object({ id: z.uuid() }) } },
    async (request) => {
      const [row] = await t.db
        .select({ id: bookings.id })
        .from(bookings)
        .where(ownBookings(request.booker, request.params.id));
      return { data: orNotFound(row) };
    },
  );
  app.get('/test/bookings', { config: { access: 'BOOKER' } }, async (request) => ({
    data: await t.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(ownBookings(request.booker))
      .orderBy(bookings.id),
  }));
});
afterEach(() => api.app.close());

const LOCAL = { 'x-forwarded-proto': undefined };

const verify = (grant: BookerGrant, headers?: Record<string, string | undefined>) =>
  api.request({ method: 'POST', url: '/test/verify', body: grant, headers });
const get = (url: string, booker?: string, headers?: Record<string, string | undefined>) =>
  api.request({ method: 'GET', url, booker, headers });

function cookieOf(res: LightMyRequestResponse) {
  const [cookie, ...others] = res.cookies;
  if (!cookie || others.length > 0) throw new Error('expected exactly one cookie');
  return cookie;
}
const signIn = async (grant: BookerGrant) => cookieOf(await verify(grant)).value;

const EMAIL: BookerGrant = { scope: 'EMAIL', email: 'booker@example.test' };

describe('booker cookie', () => {
  it('is __Host-, Secure, HttpOnly and Lax over https; the database has only its hash', async () => {
    const cookie = cookieOf(await verify(EMAIL));
    expect(cookie).toMatchObject({
      name: '__Host-tr_booker',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 2 * 3600,
    });
    expect(cookie).not.toHaveProperty('domain');
    const rows = await t.db.select().from(bookerSessions);
    expect(rows.map(({ id }) => id)).toEqual([hashToken(cookie.value)]);
    expect(api.logs()).not.toContain(cookie.value);
    expect(api.logs()).not.toContain('booker@example.test');
  });

  it('is tr_booker without Secure over http, and that name counts for nothing over https', async () => {
    const cookie = cookieOf(await verify(EMAIL, LOCAL));
    expect(cookie).toMatchObject({ name: 'tr_booker', httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie).not.toHaveProperty('secure');
    const header = { cookie: `tr_booker=${cookie.value}` };
    expect((await get('/test/session', undefined, { ...LOCAL, ...header })).statusCode).toBe(200);
    expect((await get('/test/session', undefined, header)).statusCode).toBe(401);
  });

  it('is accepted when the web server passes it on over the internal http network', async () => {
    expect((await get('/test/session', await signIn(EMAIL), LOCAL)).statusCode).toBe(200);
  });

  it('is not an account cookie, and an account cookie is not one', async () => {
    const token = await signIn(EMAIL);
    const me = await api.request({ method: 'GET', url: '/api/auth/me', session: token });
    expect(me.statusCode).toBe(401);
    const asAccount = await api.request({ method: 'GET', url: '/test/session', session: token });
    expect(asAccount.statusCode).toBe(401);
  });

  it.each(['', 'short', 'A'.repeat(43), `${'A'.repeat(42)}%`, 'x'.repeat(5000)])(
    'a made-up cookie is 401: %s',
    async (value) => {
      const res = await get('/test/session', value);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    },
  );
});

describe('how long a booker session lasts', () => {
  it('EMAIL 2 hours, ITEM 24 hours, not extended by use', async () => {
    const { id: bookingId, contactEmail: email } = await createBooking(t.db);
    const grants = [
      [EMAIL, 2],
      [{ scope: 'ITEM', email, bookingId }, 24],
    ] as const;
    for (const [grant, hours] of grants) {
      const cookie = cookieOf(await verify(grant));
      expect(cookie.maxAge).toBe(hours * 3600);
      const load = async () => {
        const [row] = await t.db
          .select()
          .from(bookerSessions)
          .where(eq(bookerSessions.id, hashToken(cookie.value)));
        if (!row) throw new Error('no session');
        return row;
      };
      const before = await load();
      expect(before.expiresAt.getTime() - before.createdAt.getTime()).toBe(hours * 3_600_000);
      expect((await get('/test/session', cookie.value)).statusCode).toBe(200);
      expect(await load()).toEqual(before);
    }
  });

  it('is 401 once it has expired', async () => {
    const token = await signIn(EMAIL);
    await t.db.update(bookerSessions).set({ expiresAt: sql`now() - interval '1 minute'` });
    expect((await get('/test/session', token)).statusCode).toBe(401);
  });

  it('ends at logout: the cookie is cleared and the token no longer works', async () => {
    const token = await signIn(EMAIL);
    const other = await signIn(EMAIL);
    const res = await api.request({ method: 'POST', url: '/test/logout', booker: token });
    expect(res.statusCode).toBe(200);
    expect(cookieOf(res)).toMatchObject({ name: '__Host-tr_booker', value: '', path: '/' });
    expect((await get('/test/session', token)).statusCode).toBe(401);
    expect((await get('/test/session', other)).statusCode).toBe(200);
  });

  it('revokeBookerSessionsOf ends the ITEM sessions of one item and no others', async () => {
    const email = 'booker@example.test';
    const booking = await createBooking(t.db, { contactEmail: email });
    const visit = await createVisit(t.db, { contactEmail: email });
    const forBooking = await signIn({ scope: 'ITEM', email, bookingId: booking.id });
    const forVisit = await signIn({ scope: 'ITEM', email, visitId: visit.id });
    const forEmail = await signIn(EMAIL);
    const statuses = async () =>
      Promise.all(
        [forBooking, forVisit, forEmail].map(
          async (token) => (await get('/test/session', token)).statusCode,
        ),
      );

    await revokeBookerSessionsOf(t.db, { bookingId: booking.id });
    expect(await statuses()).toEqual([401, 200, 200]);
    await revokeBookerSessionsOf(t.db, { visitId: visit.id });
    expect(await statuses()).toEqual([401, 401, 200]);
  });
});

describe('R15: what a booker session can see', () => {
  const twoOfOneEmail = async () => {
    const email = 'booker@example.test';
    const first = await createBooking(t.db, { contactEmail: email });
    const second = await createBooking(t.db, { contactEmail: email, status: 'EXPIRED' });
    const foreign = await createBooking(t.db);
    return { email, first, second, foreign };
  };

  it('ITEM: one item; another of the same email looks like one that does not exist', async () => {
    const { email, first, second, foreign } = await twoOfOneEmail();
    const token = await signIn({ scope: 'ITEM', email, bookingId: first.id });
    expect((await get('/test/session', token)).json()).toEqual({
      data: { email, scope: 'ITEM', bookingId: first.id, visitId: null },
    });
    expect((await get(`/test/bookings/${first.id}`, token)).statusCode).toBe(200);
    expect((await get('/test/bookings', token)).json()).toEqual({ data: [{ id: first.id }] });

    const missing = await get('/test/bookings/11111111-1111-4111-8111-111111111111', token);
    expect(missing.statusCode).toBe(404);
    for (const { id } of [second, foreign]) {
      const res = await get(`/test/bookings/${id}`, token);
      expect(res.statusCode).toBe(404);
      expect(res.body).toBe(missing.body);
      const variable = ['x-request-id', 'date'];
      const headers = (r: LightMyRequestResponse) =>
        Object.entries(r.headers).filter(([name]) => !variable.includes(name));
      expect(headers(res)).toEqual(headers(missing));
    }
  });

  it('EMAIL: every item of that email in any letter case, and nothing else', async () => {
    const { first, second, foreign } = await twoOfOneEmail();
    const token = await signIn({ scope: 'EMAIL', email: 'Booker@Example.test' });
    const own = [first.id, second.id].sort().map((id) => ({ id }));
    expect((await get('/test/bookings', token)).json()).toEqual({ data: own });
    expect((await get(`/test/bookings/${second.id}`, token)).statusCode).toBe(200);
    expect((await get(`/test/bookings/${foreign.id}`, token)).statusCode).toBe(404);
  });

  it('a session for a visit sees no booking', async () => {
    const { email, first } = await twoOfOneEmail();
    const visit = await createVisit(t.db, { contactEmail: email });
    const token = await signIn({ scope: 'ITEM', email, visitId: visit.id });
    expect((await get(`/test/bookings/${first.id}`, token)).statusCode).toBe(404);
    expect((await get('/test/bookings', token)).json()).toEqual({ data: [] });
  });
});
