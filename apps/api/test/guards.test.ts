import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { bookings, tenancies, visits } from '../src/db/schema';
import { orNotFound } from '../src/http/errors';
import { openSession } from '../src/modules/auth/session';
import { ownBookings, ownVisits } from '../src/modules/booker/ownership';
import { openBookerSession } from '../src/modules/booker/session';
import { createTestApi, type TestApi } from './auth-client';
import {
  answerWithPasswordChangePending,
  checkIgnoresAccount,
  checkOutEveryone,
  checkStatuses,
  findGaps,
  type Harness,
  type MatrixRow,
} from './authz-harness';
import {
  forAccounts,
  forAdmins,
  forBookers,
  forCurrentResidents,
  forEmailBookers,
  forEveryone,
} from './authz-matrix';
import { useTestDb } from './db';
import { createAdmin, createBooking, createTenancy, createUser } from './factories';

/**
 * The guards on routes that exist only here, one per access class, checked by the same harness as
 * the routes of the app.
 */

const t = useTestDb();
let api: TestApi;
let harness: Harness;

beforeEach(() => {
  api = createTestApi(t.db);
  harness = { api, db: t.db, storage: undefined as never };
  const { app } = api;
  const ok = () => ({ data: 'ok' });
  const params = z.object({ id: z.uuid() });

  app.get('/test/public', { config: { access: 'PUBLIC' } }, ok);
  app.get('/test/auth', { config: { access: 'AUTH' } }, (request) => ({
    data: request.user.role,
  }));
  app.get('/test/resident', { config: { access: 'RESIDENT' } }, (request) => ({
    data: request.user.residence?.roomNumber,
  }));
  app.post(
    '/test/admin',
    { config: { access: 'ADMIN' }, schema: { body: z.object({ name: z.string() }) } },
    ok,
  );
  app.get('/test/booker', { config: { access: 'BOOKER' } }, (request) => ({
    data: request.booker.scope,
  }));
  app.post('/test/booker/new', { config: { access: 'BOOKER', bookerScope: 'EMAIL' } }, ok);
  app.get(
    '/test/booker/bookings/:id',
    { config: { access: 'BOOKER' }, schema: { params } },
    async (request) => {
      const [row] = await t.db
        .select({ status: bookings.status })
        .from(bookings)
        .where(ownBookings(request.booker, request.params.id));
      return { data: orNotFound(row) };
    },
  );
  app.get(
    '/test/booker/visits/:id',
    { config: { access: 'BOOKER' }, schema: { params } },
    async (request) => {
      const [row] = await t.db
        .select({ status: visits.status })
        .from(visits)
        .where(ownVisits(request.booker, request.params.id));
      return { data: orNotFound(row) };
    },
  );
});
afterEach(() => api.app.close());

const ROWS: MatrixRow[] = [
  { route: 'GET /test/public', ...forEveryone(200) },
  { route: 'GET /test/auth', ...forAccounts(200) },
  { route: 'GET /test/resident', ...forCurrentResidents(200) },
  { route: 'POST /test/admin', ...forAdmins(200), request: () => ({ payload: { name: 'x' } }) },
  { route: 'GET /test/booker', ...forBookers(200) },
  { route: 'POST /test/booker/new', ...forEmailBookers(200) },
  {
    route: 'GET /test/booker/bookings/:id',
    note: 'own',
    ...forBookers(200),
    request: ({ booking }) => ({ params: { id: booking.id } }),
  },
  {
    route: 'GET /test/booker/bookings/:id',
    note: 'another of the same email',
    access: 'BOOKER',
    statuses: { ...forBookers(200).statuses, bookerItem: 404 },
    request: async ({ db, booking }) => {
      const other = await createBooking(db, {
        contactEmail: booking.contactEmail,
        status: 'EXPIRED',
      });
      return { params: { id: other.id } };
    },
  },
  {
    route: 'GET /test/booker/bookings/:id',
    note: "someone else's",
    ...forBookers(404),
    request: async ({ db }) => ({ params: { id: (await createBooking(db)).id } }),
  },
  {
    route: 'GET /test/booker/visits/:id',
    note: 'own',
    bookerItem: 'visit',
    ...forBookers(200),
    request: ({ visit }) => ({ params: { id: visit.id } }),
  },
  {
    route: 'GET /test/booker/visits/:id',
    note: 'the session is for a booking',
    access: 'BOOKER',
    statuses: { ...forBookers(200).statuses, bookerItem: 404 },
    request: ({ visit }) => ({ params: { id: visit.id } }),
  },
];
const named = (rows: MatrixRow[]) =>
  rows.map((row) => [row.note ? `${row.route} — ${row.note}` : row.route, row] as const);

describe('guards by declared access', () => {
  it('have a row here for every test route', async () => {
    const own = api.app.routes.filter(({ url }) => url.startsWith('/test/'));
    await api.app.ready();
    expect(findGaps(own, ROWS)).toEqual([]);
  });

  it.each(named(ROWS))('%s', (_name, row) => checkStatuses(harness, row));

  it.each(named(ROWS.filter(({ access }) => access === 'PUBLIC' || access === 'BOOKER')))(
    '%s: the same with an account cookie',
    (_name, row) => checkIgnoresAccount(harness, row),
  );

  it.each(named(ROWS.filter(({ access }) => access !== 'PUBLIC' && access !== 'BOOKER')))(
    '%s: refused while the password must be changed',
    async (_name, row) => {
      for (const actor of ['resident', 'admin'] as const) {
        expect(await answerWithPasswordChangePending(harness, row, actor)).toBe(
          '403 PASSWORD_CHANGE_REQUIRED',
        );
      }
    },
  );

  it('answer before the body is validated', async () => {
    const sessionOf = async (user: Awaited<ReturnType<typeof createUser>>) =>
      (await t.db.transaction((tx) => openSession(tx, user, { ip: '203.0.113.10' }))).token;
    const post = async (session?: string) =>
      (await api.request({ method: 'POST', url: '/test/admin', body: { name: 1 }, session }))
        .statusCode;
    expect(await post()).toBe(401);
    expect(await post(await sessionOf(await createUser(t.db)))).toBe(403);
    expect(await post(await sessionOf(await createAdmin(t.db)))).toBe(400);
  });
});

describe('RESIDENT follows the tenancy as it is now (AC-16)', () => {
  it('ends with check-out and returns with the next check-in, in the same session', async () => {
    const user = await createUser(t.db);
    const { token } = await t.db.transaction((tx) => openSession(tx, user, { ip: '203.0.113.10' }));
    const status = async () =>
      (await api.request({ method: 'GET', url: '/test/resident', session: token })).statusCode;

    expect(await status()).toBe(403);
    await createTenancy(t.db, { userId: user.id });
    expect(await status()).toBe(200);
    await checkOutEveryone(t.db);
    expect(await status()).toBe(403);
    expect(await t.db.$count(tenancies, eq(tenancies.userId, user.id))).toBe(1);
  });

  it('refuses an ADMIN even with a tenancy', async () => {
    const admin = await createAdmin(t.db);
    await createTenancy(t.db, { userId: admin.id });
    const { token } = await t.db.transaction((tx) =>
      openSession(tx, admin, { ip: '203.0.113.10' }),
    );
    const res = await api.request({ method: 'GET', url: '/test/resident', session: token });
    expect(res.statusCode).toBe(403);
  });
});

describe('a handler cannot read a session its route did not declare', () => {
  it.each([
    ['request.user on PUBLIC', 'PUBLIC', 'user'],
    ['request.booker on PUBLIC', 'PUBLIC', 'booker'],
    ['app.authenticate on PUBLIC', 'PUBLIC', 'authenticate'],
    ['app.authenticateBooker on PUBLIC', 'PUBLIC', 'authenticateBooker'],
    ['request.user on BOOKER', 'BOOKER', 'user'],
    ['app.authenticate on BOOKER', 'BOOKER', 'authenticate'],
    ['request.booker on ADMIN', 'ADMIN', 'booker'],
    ['app.authenticateBooker on ADMIN', 'ADMIN', 'authenticateBooker'],
  ] as const)('%s is a programming error', async (_case, access, what) => {
    let caught: unknown;
    api.app.get('/test/peek', { config: { access } }, async (request, reply) => {
      try {
        if (what === 'user' || what === 'booker') void request[what];
        else await api.app[what](request, reply);
      } catch (error) {
        caught = error;
      }
      return { data: null };
    });
    // Both sessions are there to be read.
    const admin = await createAdmin(t.db);
    const booking = await createBooking(t.db);
    const [account, booker] = await t.db.transaction(async (tx) => [
      await openSession(tx, admin, { ip: '203.0.113.10' }),
      await openBookerSession(tx, { scope: 'EMAIL', email: booking.contactEmail }),
    ]);
    const res = await api.request({
      method: 'GET',
      url: '/test/peek',
      session: account.token,
      booker: booker.token,
    });
    expect(res.statusCode).toBe(200);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/route/);
  });
});
