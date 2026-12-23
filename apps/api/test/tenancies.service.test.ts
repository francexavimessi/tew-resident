import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bookings, passwordTokens, sessions, tenancies, users } from '../src/db/schema';
import { createBooking as book } from '../src/modules/bookings/service';
import { checkIn, checkOut } from '../src/modules/tenancies/service';
import { createToken } from '../src/security/tokens';
import { createTestApi, TEST_PASSWORD, testPasswordHash } from './auth-client';
import { useTestDb } from './db';
import {
  addManageLink,
  audits,
  bookingRow,
  day,
  errorOf,
  events,
  openLinks,
  outcomeOf,
  roomStatus,
} from './domain';
import { createAdmin, createBooking, createRoom, createTenancy, createUser } from './factories';
import { assertInvariants } from './invariants';
import { createTestNotifications, tokenIn } from './mail-capture';

const t = useTestDb();
let adminId: string;
let today: string;
beforeEach(async () => {
  adminId = (await createAdmin(t.db)).id;
  today = await day(t.db);
});
afterEach(() => assertInvariants(t.db));

const EMAIL = 'resident@example.test';
const approved = (overrides: Parameters<typeof createBooking>[1] = {}) =>
  createBooking(t.db, { status: 'APPROVED', contactEmail: EMAIL, ...overrides });
const moveIn = (bookingId: string, startDate = today) =>
  checkIn(t.db, adminId, bookingId, {
    startDate,
    startWaterReading: 120,
    startElectricReading: 3400,
  });
const moveOut = (
  tenancyId: string,
  endDate = today,
  roomStatus: 'AVAILABLE' | 'MAINTENANCE' = 'AVAILABLE',
) => checkOut(t.db, adminId, tenancyId, { endDate, roomStatus });

async function tenancyRow(id: string) {
  const [row] = await t.db.select().from(tenancies).where(eq(tenancies.id, id));
  return row;
}
async function userRow(id: string) {
  const [row] = await t.db.select().from(users).where(eq(users.id, id));
  return row;
}

describe('AC-15: check-in', () => {
  it('makes the tenancy, the account without a password and the link to set one', async () => {
    const room = await createRoom(t.db, { monthlyRentSatang: 999_000, depositSatang: 0 });
    const booking = await approved({
      roomId: room.id,
      quotedRentSatang: 430_000,
      quotedDepositSatang: 860_000,
    });
    await addManageLink(t.db, booking.id);
    const { tenancyId, userId, account } = await moveIn(booking.id);

    expect(account).toBe('CREATED');
    expect(await tenancyRow(tenancyId)).toMatchObject({
      status: 'ACTIVE',
      roomId: room.id,
      userId,
      bookingId: booking.id,
      startDate: today,
      endDate: null,
      // What was agreed on when booking, not what the room costs now.
      monthlyRentSatang: 430_000,
      depositSatang: 860_000,
      startWaterReading: 120,
      startElectricReading: 3400,
    });
    expect(await userRow(userId)).toMatchObject({
      email: EMAIL,
      fullName: booking.contactName,
      phone: booking.contactPhone,
      role: 'RESIDENT',
      isActive: true,
      passwordHash: null,
    });
    expect(await bookingRow(t.db, booking.id)).toMatchObject({
      status: 'CHECKED_IN',
      checkedInAt: expect.any(Date),
    });
    expect(await roomStatus(t.db, room.id)).toBe('OCCUPIED');
    expect(await openLinks(t.db, booking.id)).toBe(0);
    expect(await events(t.db, userId)).toEqual(['RESIDENT_ACCOUNT_READY']);
    expect(await audits(t.db, booking.id)).toEqual([
      {
        action: 'BOOKING_CHECKED_IN',
        actorKind: 'ADMIN',
        actorUserId: adminId,
        data: { tenancyId, userId, account: 'CREATED' },
      },
    ]);
    expect(await audits(t.db, userId)).toMatchObject([
      { action: 'USER_CREATED', actorUserId: adminId, data: { role: 'RESIDENT' } },
    ]);

    const n = createTestNotifications(t.db);
    await n.runOnce();
    const api = createTestApi(t.db);
    const set = await api.request({
      method: 'POST',
      url: '/api/auth/password-token',
      body: { token: tokenIn(n.mail.to(EMAIL).at(-1)), password: 'my-first-password' },
    });
    expect(set.statusCode).toBe(200);
    await api.app.close();
  });

  it.each(['PENDING', 'REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_IN'] as const)(
    'is refused for a booking that is %s',
    async (status) => {
      const booking = await approved({ status, rejectReason: 'ก' });
      expect(await outcomeOf(moveIn(booking.id))).toBe('INVALID_TRANSITION');
      expect(await t.db.$count(tenancies)).toBe(0);
      expect(await t.db.$count(users)).toBe(1);
    },
  );

  it('uses the account of a former resident, who stays signed in', async () => {
    const former = await createUser(t.db, {
      email: 'Resident@Example.test',
      fullName: 'ชื่อเดิม',
      phone: null,
      passwordHash: await testPasswordHash(),
    });
    const api = createTestApi(t.db);
    const session = await api.login(EMAIL);
    const me = async () =>
      (await api.request({ method: 'GET', url: '/api/auth/me', session })).json<{
        data: { isCurrentResident: boolean };
      }>().data.isCurrentResident;
    expect(await me()).toBe(false);

    const booking = await approved();
    const { userId, account } = await moveIn(booking.id);
    expect({ userId, account }).toEqual({ userId: former.id, account: 'EXISTING' });
    expect(await userRow(userId)).toMatchObject({
      fullName: booking.contactName,
      phone: booking.contactPhone,
      passwordHash: former.passwordHash,
      email: former.email,
    });
    expect(await me()).toBe(true);
    expect(await events(t.db, userId)).toEqual(['RESIDENT_ACCOUNT_READY']);
    expect(await audits(t.db, userId)).toMatchObject([
      { action: 'USER_UPDATED', data: { fields: ['fullName', 'phone'] } },
    ]);
    await api.app.close();
  });

  it('opens a closed account only to whoever reads its email', async () => {
    const closed = await createUser(t.db, {
      email: EMAIL,
      isActive: false,
      passwordHash: await testPasswordHash(),
      mustChangePassword: true,
    });
    // Closing ends these; if any were left, they must not come back to life with the account.
    await t.db.insert(sessions).values({
      id: createToken().hash,
      userId: closed.id,
      expiresAt: sql`now() + interval '1 day'`,
      ip: '203.0.113.1',
    });
    await t.db.insert(passwordTokens).values({
      userId: closed.id,
      purpose: 'RESET',
      tokenHash: createToken().hash,
      expiresAt: sql`now() + interval '1 day'`,
    });
    const { userId, account } = await moveIn((await approved()).id);
    expect({ userId, account }).toEqual({ userId: closed.id, account: 'REOPENED' });
    expect(await userRow(userId)).toMatchObject({
      isActive: true,
      passwordHash: null,
      mustChangePassword: false,
    });
    expect(await t.db.$count(sessions)).toBe(0);
    expect(await t.db.$count(passwordTokens, sql`used_at IS NULL`)).toBe(0);
    const api = createTestApi(t.db);
    const res = await api.request({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: EMAIL, password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(401);
    await api.app.close();
    expect(await audits(t.db, userId)).toMatchObject([
      { action: 'USER_UPDATED', data: { isActive: true } },
    ]);
  });

  it('G25: is refused for the email of an ADMIN, open or closed', async () => {
    for (const isActive of [true, false]) {
      const email = `admin-${isActive}@example.test`;
      const admin = await createAdmin(t.db, { email: email.toUpperCase(), isActive });
      const booking = await approved({ contactEmail: email });
      expect(await outcomeOf(moveIn(booking.id))).toBe('EMAIL_IS_ADMIN');
      expect(await userRow(admin.id)).toEqual(admin);
      expect((await bookingRow(t.db, booking.id)).status).toBe('APPROVED');
    }
  });

  it('is refused for someone who still lives in another room', async () => {
    const user = await createUser(t.db, { email: EMAIL });
    await createTenancy(t.db, { userId: user.id });
    const booking = await approved();
    expect(await errorOf(moveIn(booking.id))).toMatchObject({ code: 'ACTIVE_TENANCY_EXISTS' });
    expect(await userRow(user.id)).toEqual(user);
    expect((await bookingRow(t.db, booking.id)).status).toBe('APPROVED');
    expect(await events(t.db, user.id)).toEqual([]);
  });

  it('is refused for a day more than a year away, such as a year of the other calendar', async () => {
    const booking = await approved();
    for (const startDate of [
      await day(t.db, 367),
      await day(t.db, -367),
      '2569-12-23',
      '0000-01-01',
    ]) {
      const error = await errorOf(moveIn(booking.id, startDate));
      expect(error).toMatchObject({ code: 'VALIDATION', fields: { startDate: error.message } });
    }
    const { tenancyId } = await moveIn(booking.id, await day(t.db, 5));
    expect((await tenancyRow(tenancyId))?.startDate).toBe(await day(t.db, 5));
  });

  it('changes nothing when a later step fails', async () => {
    const booking = await approved();
    const existing = await createUser(t.db, { email: EMAIL, isActive: false });
    await t.db.execute(sql`
      CREATE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'injected'; END $$`);
    await t.db.execute(sql`
      CREATE TRIGGER test_fail AFTER INSERT ON tenancies FOR EACH ROW EXECUTE FUNCTION test_fail()`);
    try {
      await expect(moveIn(booking.id)).rejects.toThrow();
    } finally {
      await t.db.execute(sql`DROP FUNCTION test_fail CASCADE`);
    }
    expect(await userRow(existing.id)).toEqual(existing);
    expect(await bookingRow(t.db, booking.id)).toEqual(booking);
    expect(await t.db.$count(tenancies)).toBe(0);
    expect(await events(t.db, existing.id)).toEqual([]);
    expect(await audits(t.db, booking.id)).toEqual([]);
    expect(await outcomeOf(moveIn(booking.id))).toBe('ok');
  });
});

describe('AC-16: check-out', () => {
  it.each(['AVAILABLE', 'MAINTENANCE'] as const)(
    'ends the tenancy and access at once; the room is then %s',
    async (after) => {
      const user = await createUser(t.db, { email: EMAIL, passwordHash: await testPasswordHash() });
      const tenancy = await createTenancy(t.db, {
        userId: user.id,
        startDate: await day(t.db, -30),
      });
      const api = createTestApi(t.db);
      const session = await api.login(EMAIL);
      const me = async (token: string) =>
        (await api.request({ method: 'GET', url: '/api/auth/me', session: token })).json<{
          data: object;
        }>().data;
      expect(await me(session)).toMatchObject({ isCurrentResident: true });

      await moveOut(tenancy.id, today, after);
      expect(await tenancyRow(tenancy.id)).toMatchObject({
        status: 'ENDED',
        endDate: today,
        endedBy: adminId,
      });
      expect(await roomStatus(t.db, tenancy.roomId)).toBe(after);
      expect(await userRow(user.id)).toMatchObject({ role: 'RESIDENT', isActive: true });
      const former = { isCurrentResident: false, residence: null };
      expect(await me(session)).toMatchObject(former);
      expect(await me(await api.login(EMAIL))).toMatchObject(former);
      await api.app.close();
      expect(await audits(t.db, tenancy.id)).toEqual([
        {
          action: 'TENANCY_ENDED',
          actorKind: 'ADMIN',
          actorUserId: adminId,
          data: { roomId: tenancy.roomId, roomStatus: after },
        },
      ]);
      expect(await outcomeOf(moveOut(tenancy.id))).toBe('INVALID_TRANSITION');
      expect(await outcomeOf(moveOut(adminId))).toBe('NOT_FOUND');
    },
  );

  it('the last day is from the first day to today', async () => {
    const tenancy = await createTenancy(t.db, { startDate: await day(t.db, -3) });
    for (const endDate of [await day(t.db, -4), await day(t.db, 1), '0000-01-01']) {
      const error = await errorOf(moveOut(tenancy.id, endDate));
      expect(error).toMatchObject({ code: 'VALIDATION', fields: { endDate: error.message } });
    }
    expect((await tenancyRow(tenancy.id))?.status).toBe('ACTIVE');
    expect(await outcomeOf(moveOut(tenancy.id, await day(t.db, -3)))).toBe('ok');
  });

  it('someone who leaves before their first day is checked out as of that day', async () => {
    const start = await day(t.db, 3);
    const tenancy = await createTenancy(t.db, { startDate: start });
    expect(await outcomeOf(moveOut(tenancy.id, await day(t.db, 2)))).toBe('VALIDATION');
    expect(await outcomeOf(moveOut(tenancy.id, start))).toBe('ok');
  });

  it('a former resident books, checks in and has the same account again', async () => {
    const first = await moveIn((await approved()).id);
    await moveOut(first.tenancyId);
    const room = await createRoom(t.db);
    const { id } = await t.db.transaction((tx) =>
      book(tx, {
        source: 'ADMIN',
        adminId,
        roomId: room.id,
        moveInDate: today,
        contact: { name: 'คนเดิม', email: EMAIL, phone: '0812345678' },
      }),
    );
    await t.db.update(bookings).set({ status: 'APPROVED' }).where(eq(bookings.id, id));
    const second = await moveIn(id);
    expect(second).toMatchObject({ userId: first.userId, account: 'EXISTING' });
    expect(await events(t.db, first.userId)).toHaveLength(2);
  });
});
