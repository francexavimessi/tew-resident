import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { currentTime } from '../src/db/clock';
import { createDb, type Database, type DbConnection } from '../src/db/client';
import { lockEmail } from '../src/db/lock-order';
import { lockRoom } from '../src/db/room-lock';
import { bookings, files, rooms, users } from '../src/db/schema';
import { confirmBooking } from '../src/modules/bookings/confirm';
import { expireStaleHolds } from '../src/modules/bookings/expire';
import {
  adminCancel,
  approve,
  attachDepositSlip,
  cancelByBooker,
  createBooking as book,
  type NewBooking,
  reject,
} from '../src/modules/bookings/service';
import { setMaintenance } from '../src/modules/rooms/room-state';
import { openResidentAccount } from '../src/modules/tenancies/account';
import { checkIn, checkOut } from '../src/modules/tenancies/service';
import { createUsersService } from '../src/modules/users/service';
import { useTestDb } from './db';
import {
  audits,
  bookingRow,
  day,
  emailSession,
  events,
  holdOpen,
  outcomeOf,
  pause,
  releaseHeld,
  roomStatus,
  untilBlockedBy,
  untilWaiting,
} from './domain';
import {
  type Booking,
  createAdmin,
  createBooking,
  createFile,
  createRoom,
  createTenancy,
  createUser,
} from './factories';
import { assertInvariants } from './invariants';
import { TEST_HMAC_KEY } from './mail-capture';
import { createTestVerification } from './verification-client';

/**
 * Every test makes the transactions really overlap: one is held open with its locks until the
 * others are seen waiting for it. Each runs on a connection of its own.
 */
const t = useTestDb();
let connection: DbConnection;
let db: Database;
beforeAll(() => {
  connection = createDb(t.url, { max: 10, applicationName: 'tew-resident-test-race' });
  db = connection.db;
});
afterAll(() => connection.close());

let adminId: string;
let tomorrow: string;
beforeEach(async () => {
  adminId = (await createAdmin(t.db)).id;
  tomorrow = await day(t.db, 1);
});
afterEach(async () => {
  await releaseHeld();
  await assertInvariants(t.db);
});

const waiting = (count = 1) => untilWaiting(t.pool, count);
const contact = (email: string) => ({ name: 'ผู้จอง', email, phone: '0812345678' });
const web = (roomId: string, email: string): NewBooking => ({
  source: 'WEB',
  roomId,
  contact: contact(email),
  moveInDate: tomorrow,
  consentAt: new Date(),
  emailVerifiedAt: new Date(),
});
const byAdmin = (roomId: string, email: string): NewBooking => ({
  source: 'ADMIN',
  adminId,
  roomId,
  contact: contact(email),
  moveInDate: tomorrow,
});
const create = (booking: NewBooking) => db.transaction((tx) => book(tx, booking));
const sweep = () => db.transaction((tx) => expireStaleHolds(tx));
const endHold = (id: string, at = sql`now() - interval '1 minute'`) =>
  t.db.update(bookings).set({ holdExpiresAt: at }).where(eq(bookings.id, id));
const moveIn = (bookingId: string) =>
  checkIn(db, adminId, bookingId, {
    startDate: tomorrow,
    startWaterReading: 0,
    startElectricReading: 0,
  });

/** Starts all of them while `holder` keeps them waiting, then lets go. */
async function race(
  holder: Parameters<typeof holdOpen<unknown>>[1],
  actions: (() => Promise<unknown>)[],
): Promise<string[]> {
  const held = await holdOpen(db, holder);
  const outcomes = Promise.all(actions.map((action) => outcomeOf(action())));
  outcomes.catch(() => undefined); // Awaited below, unless the wait fails first.
  await waiting(actions.length);
  await held.commit();
  return outcomes;
}

describe('AC-10, AC-11: two bookings at once', () => {
  it('two emails, one room, 20 rounds: one gets it, the other is told', async () => {
    for (let round = 0; round < 20; round += 1) {
      const room = await createRoom(t.db);
      const outcomes = await race(
        (tx) => lockRoom(tx, room.id),
        ['a', 'b'].map((who) => () => create(web(room.id, `${who}${round}@example.test`))),
      );
      expect(outcomes.sort()).toEqual(['ROOM_NOT_AVAILABLE', 'ok']);
    }
    expect(await t.db.$count(bookings)).toBe(20);
  });

  it('one email, two rooms: one', async () => {
    const [first, second] = [await createRoom(t.db), await createRoom(t.db)];
    const outcomes = await race(
      (tx) => lockEmail(tx, 'A@example.test'),
      [first, second].map(
        ({ id }) =>
          () =>
            create(web(id, 'a@example.test')),
      ),
    );
    expect(outcomes.sort()).toEqual(['ACTIVE_BOOKING_EXISTS', 'ok']);
  });

  it('one email in another room, written without the lock: still no 500', async () => {
    const [first, second] = [await createRoom(t.db), await createRoom(t.db)];
    const outcomes = await race(
      (tx) => createBooking(tx, { roomId: first.id, contactEmail: 'a@example.test' }),
      [() => create(web(second.id, 'a@example.test'))],
    );
    expect(outcomes).toEqual(['ACTIVE_BOOKING_EXISTS']);
  });

  it('an admin and a booker who confirms the email: one', async () => {
    const room = await createRoom(t.db);
    const v = createTestVerification(db, { BOOKING: confirmBooking });
    const { verificationId } = await v.service.createRequest({
      purpose: 'BOOKING',
      email: 'web@example.test',
      ip: '2001:db8::1',
      payload: {
        roomId: room.id,
        moveInDate: tomorrow,
        contactName: 'ผู้จอง',
        contactPhone: '0812345678',
      },
    });
    const { code } = await v.readMail('web@example.test');
    const held = await holdOpen(db, (tx) => lockRoom(tx, room.id));
    const confirmed = v.service.confirmCode(verificationId, code);
    const byHand = outcomeOf(create(byAdmin(room.id, 'phone@example.test')));
    await waiting(2);
    await held.commit();
    const { result, session } = await confirmed;
    expect([result.outcome, await byHand].sort()).toEqual(
      result.outcome === 'BOOKING_CREATED'
        ? ['BOOKING_CREATED', 'ROOM_NOT_AVAILABLE']
        : ['ROOM_NOT_AVAILABLE', 'ok'],
    );
    expect(session).not.toBeNull();
    expect(await t.db.$count(bookings)).toBe(1);
  });

  it('two people who take over each other’s rooms after both holds ended: both succeed', async () => {
    for (let round = 0; round < 5; round += 1) {
      const [x, y] = [`x${round}@example.test`, `y${round}@example.test`];
      const [ofX, ofY] = [
        await createBooking(t.db, { contactEmail: x }),
        await createBooking(t.db, { contactEmail: y }),
      ];
      await endHold(ofX.id);
      await endHold(ofY.id);
      const outcomes = await race(
        (tx) => tx.select().from(bookings).for('update'),
        [() => create(web(ofY.roomId, x)), () => create(web(ofX.roomId, y))],
      );
      expect(outcomes).toEqual(['ok', 'ok']);
      for (const { id } of [ofX, ofY]) expect(await events(t.db, id)).toEqual(['BOOKING_EXPIRED']);
    }
  });
});

describe('the room and what else changes it', () => {
  it('a booking in progress keeps the room from being closed', async () => {
    const room = await createRoom(t.db);
    const outcomes = await race(
      (tx) => book(tx, web(room.id, 'a@example.test')),
      [() => setMaintenance(db, adminId, room.id, true)],
    );
    expect(outcomes).toEqual(['INVALID_TRANSITION']);
    const [after] = await t.db.select().from(rooms);
    expect(after?.isUnderMaintenance).toBe(false);
  });

  it('a room being closed is not booked', async () => {
    const room = await createRoom(t.db);
    const outcomes = await race(
      async (tx) => {
        await lockRoom(tx, room.id);
        await tx.update(rooms).set({ isUnderMaintenance: true });
      },
      [() => create(web(room.id, 'a@example.test'))],
    );
    expect(outcomes).toEqual(['ROOM_NOT_AVAILABLE']);
  });

  it('closing and booking at once agree, whoever is first', async () => {
    for (let round = 0; round < 5; round += 1) {
      const room = await createRoom(t.db);
      const outcomes = await race(
        (tx) => lockRoom(tx, room.id),
        [
          () => setMaintenance(db, adminId, room.id, true),
          () => create(web(room.id, `m${round}@example.test`)),
        ],
      );
      const status = await roomStatus(t.db, room.id);
      expect([outcomes, status]).toEqual(
        status === 'MAINTENANCE'
          ? [['ok', 'ROOM_NOT_AVAILABLE'], status]
          : [['INVALID_TRANSITION', 'ok'], 'RESERVED'],
      );
    }
  });

  it('a room is booked the moment its resident has checked out', async () => {
    const tenancy = await createTenancy(t.db, { startDate: await day(t.db, -1) });
    const endDate = await day(t.db);
    const held = await holdOpen(db, (tx) => lockRoom(tx, tenancy.roomId));
    const out = outcomeOf(checkOut(db, adminId, tenancy.id, { endDate, roomStatus: 'AVAILABLE' }));
    await waiting(1);
    const booked = outcomeOf(create(web(tenancy.roomId, 'next@example.test')));
    await waiting(2);
    await held.commit();
    expect(await out).toBe('ok');
    expect(await booked).toBe('ok');
    expect(await roomStatus(t.db, tenancy.roomId)).toBe('RESERVED');
  });
});

describe('two decisions about one booking', () => {
  it.each([
    ['approve and cancel by the booker', 'PENDING', approve, 'cancelByBooker'],
    ['approve and reject', 'PENDING', approve, 'reject'],
    [
      'check-in and cancel',
      'APPROVED',
      (_db: Database, _admin: string, id: string) => moveIn(id),
      'adminCancel',
    ],
  ] as const)('%s: only one happens', async (_name, status, first, second) => {
    const booking = await createBooking(t.db, { status });
    const others = {
      cancelByBooker: () => cancelByBooker(db, emailSession(booking.contactEmail), booking.id),
      reject: () => reject(db, adminId, booking.id, 'ก'),
      adminCancel: () => adminCancel(db, adminId, booking.id, 'ก'),
    };
    const outcomes = await race(
      (tx) => lockRoom(tx, booking.roomId),
      [() => first(db, adminId, booking.id), others[second]],
    );
    expect(outcomes.sort()).toEqual(['INVALID_TRANSITION', 'ok']);
    expect(await audits(t.db, booking.id)).toHaveLength(1);
  });

  it('two slips at once: one stays, the others are deleted', async () => {
    const old = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const booking = await createBooking(t.db, { depositSlipFileId: old.id });
    const store = {
      upload: () => createFile(t.db, { kind: 'DEPOSIT_SLIP' }),
      deleteFile: async (id: string) => {
        await t.db.delete(files).where(eq(files.id, id));
        return true;
      },
    };
    const deps = {
      db,
      files: store,
      log: { warn: () => undefined },
      hmacKey: TEST_HMAC_KEY,
    };
    const attach = () =>
      attachDepositSlip(deps, emailSession(booking.contactEmail), booking.id, Buffer.from(''));
    expect(await race((tx) => lockRoom(tx, booking.roomId), [attach, attach])).toEqual([
      'ok',
      'ok',
    ]);
    const left = await t.db.select({ id: files.id }).from(files);
    expect(left).toEqual([{ id: (await bookingRow(t.db, booking.id)).depositSlipFileId }]);
  });

  it('check-in twice at once: one tenancy, one account', async () => {
    const booking = await createBooking(t.db, { status: 'APPROVED' });
    const outcomes = await race(
      (tx) => lockRoom(tx, booking.roomId),
      [() => moveIn(booking.id), () => moveIn(booking.id)],
    );
    expect(outcomes.sort()).toEqual(['INVALID_TRANSITION', 'ok']);
    expect(await t.db.$count(users, eq(users.role, 'RESIDENT'))).toBe(1);
  });

  it('booking again while the cancellation is being saved has to wait like after it', async () => {
    const booking = await createBooking(t.db, { contactEmail: 'a@example.test' });
    const room = await createRoom(t.db);
    const held = await holdOpen(db, (tx) => lockRoom(tx, booking.roomId));
    const cancelled = outcomeOf(cancelByBooker(db, emailSession('a@example.test'), booking.id));
    await waiting(1);
    const again = outcomeOf(create(web(room.id, 'a@example.test')));
    await waiting(2);
    await held.commit();
    expect([await cancelled, await again]).toEqual(['ok', 'BOOKING_COOLDOWN']);
  });
});

describe('the end of a hold', () => {
  /** Ends the hold after `action` has begun to wait, so its transaction started before the end. */
  async function endsWhileWaiting(roomId: string, id: string, action: () => Promise<unknown>) {
    const held = await holdOpen(db, (tx) => lockRoom(tx, roomId));
    const outcome = outcomeOf(action());
    await waiting(1);
    await pause(100); // The clock of the database can step back by some milliseconds.
    await endHold(id, sql`clock_timestamp()`);
    await pause(100);
    await held.commit();
    return outcome;
  }

  it('during the wait for the room counts: it is too late to approve or attach a slip', async () => {
    const booking = await createBooking(t.db);
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const store = { upload: () => Promise.resolve(slip), deleteFile: () => Promise.resolve(true) };
    const log = { warn: () => undefined };
    const attach = () =>
      attachDepositSlip(
        { db, files: store, log, hmacKey: TEST_HMAC_KEY },
        emailSession(booking.contactEmail),
        booking.id,
        Buffer.from(''),
      );
    expect(await endsWhileWaiting(booking.roomId, booking.id, attach)).toBe('HOLD_EXPIRED');
    await endHold(booking.id, sql`now() + interval '1 hour'`);
    const approval = () => approve(db, adminId, booking.id);
    expect(await endsWhileWaiting(booking.roomId, booking.id, approval)).toBe('HOLD_EXPIRED');
    expect((await bookingRow(t.db, booking.id)).status).toBe('PENDING');
  });

  it('during the wait for the room frees it for the next booking', async () => {
    const booking = await createBooking(t.db);
    const next = () => create(web(booking.roomId, 'next@example.test'));
    expect(await endsWhileWaiting(booking.roomId, booking.id, next)).toBe('ok');
    expect((await bookingRow(t.db, booking.id)).status).toBe('EXPIRED');
  });

  it('the sweep and an approval in progress: the approval stands', async () => {
    const booking = await createBooking(t.db);
    // The hold ends after the approval was made and before it is saved.
    const held = await holdOpen(db, (tx) =>
      tx
        .update(bookings)
        .set({ status: 'APPROVED', holdExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(bookings.id, booking.id)),
    );
    expect(await sweep()).toEqual([]);
    await held.commit();
    expect(await sweep()).toEqual([]);
    expect((await bookingRow(t.db, booking.id)).status).toBe('APPROVED');
  });

  it('reject during a sweep: the booking is EXPIRED, once', async () => {
    const booking = await createBooking(t.db);
    await endHold(booking.id);
    const outcomes = await race(expireStaleHolds, [() => reject(db, adminId, booking.id, 'ก')]);
    expect(outcomes).toEqual(['INVALID_TRANSITION']);
    expect((await bookingRow(t.db, booking.id)).status).toBe('EXPIRED');
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_EXPIRED']);
  });

  it.each([
    ['approve', (id: string) => approve(db, adminId, id)],
    [
      'cancel by the booker',
      (id: string, email: string) => cancelByBooker(db, emailSession(email), id),
    ],
  ] as const)(
    '%s during a sweep need not wait: the hold is over either way',
    async (_name, act) => {
      const booking = await createBooking(t.db);
      await endHold(booking.id);
      const held = await holdOpen(db, expireStaleHolds);
      expect(await outcomeOf(act(booking.id, booking.contactEmail))).toBe('HOLD_EXPIRED');
      await held.commit();
      expect((await bookingRow(t.db, booking.id)).status).toBe('EXPIRED');
      expect(await events(t.db, booking.id)).toEqual(['BOOKING_EXPIRED']);
    },
  );

  it('a new booking during a sweep waits for it and gets the room', async () => {
    const booking = await createBooking(t.db);
    await endHold(booking.id);
    const next = () => create(web(booking.roomId, 'next@example.test'));
    expect(await race(expireStaleHolds, [next])).toEqual(['ok']);
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_EXPIRED']);
  });

  it('two workers and a new booking end each hold once', async () => {
    const stale: Booking[] = [];
    for (let n = 0; n < 6; n += 1) stale.push(await createBooking(t.db));
    for (const { id } of stale) await endHold(id);
    const roomId = stale[3]?.roomId ?? '';
    const held = await holdOpen(db, (tx) => book(tx, web(roomId, 'next@example.test')));
    const swept = (await Promise.all([sweep(), sweep()])).flat();
    await held.commit();
    swept.push(...(await sweep()));
    expect(swept.sort()).toEqual(
      stale
        .map(({ id }) => id)
        .filter((id) => id !== stale[3]?.id)
        .sort(),
    );
    for (const { id } of stale) {
      expect((await bookingRow(t.db, id)).status).toBe('EXPIRED');
      expect(await events(t.db, id)).toEqual(['BOOKING_EXPIRED']);
      expect(await audits(t.db, id)).toHaveLength(1);
    }
  });
});

describe('accounts', () => {
  const service = () => createUsersService({ db, hmacKey: TEST_HMAC_KEY });
  const actor = (id: string) =>
    ({ id, sessionId: 'test' }) as Parameters<ReturnType<typeof service>['update']>[0];

  it('two new residents with one email at once: one account', async () => {
    const person = { email: 'new@example.test', fullName: 'ก', phone: '0812345678' };
    const open = (tx: Parameters<typeof openResidentAccount>[0]) =>
      openResidentAccount(tx, person, adminId);
    const held = await holdOpen(db, open);
    const second = db.transaction(open);
    await waiting(1);
    await held.commit();
    expect(await second).toEqual({ ...held.result, account: 'EXISTING' });
    expect(await t.db.$count(users, eq(users.role, 'RESIDENT'))).toBe(1);
  });

  it('check-in while the account is being closed opens it again', async () => {
    const booking = await createBooking(t.db, { status: 'APPROVED' });
    // Same name and phone: check-in has nothing to update unless it sees that it was closed.
    const user = await createUser(t.db, {
      email: booking.contactEmail,
      fullName: booking.contactName,
      phone: booking.contactPhone,
    });
    // As closing does it: the account is locked first and changed a moment later.
    const held = await holdOpen(db, (tx) =>
      tx.select().from(users).where(eq(users.id, user.id)).for('update'),
    );
    const outcome = outcomeOf(moveIn(booking.id));
    await waiting(1);
    await held.tx.update(users).set({ isActive: false }).where(eq(users.id, user.id));
    await held.commit();
    expect(await outcome).toBe('ok');
    const [after] = await t.db.select().from(users).where(eq(users.id, user.id));
    expect(after?.isActive).toBe(true);
  });

  it('closing the account waits for the check-in, and is then refused', async () => {
    const booking = await createBooking(t.db, { status: 'APPROVED' });
    const user = await createUser(t.db, { email: booking.contactEmail });
    const held = await holdOpen(db, (tx) => lockRoom(tx, booking.roomId));
    const checkedIn = outcomeOf(moveIn(booking.id));
    await waiting(1);
    const closer = await holdOpen(db, (tx) =>
      tx.select().from(users).where(eq(users.id, user.id)).for('update'),
    );
    await held.commit();
    // Not `waiting(1)`: that could still see the check-in wait for the room.
    await untilBlockedBy(t.pool, closer.tx);
    const closed = outcomeOf(service().update(actor(adminId), user.id, { isActive: false }));
    await waiting(2);
    await closer.commit();
    expect(await checkedIn).toBe('ok');
    expect(await closed).toBe('ACTIVE_TENANCY_EXISTS');
  });

  /**
   * Closing an account locks every admin, then the account. Each of these used to be able to hold
   * the account while its audit row waited for the admin.
   */
  it.each([
    ['check-in', (booking: string) => moveIn(booking)],
    [
      'an edit of the account',
      (_booking: string, user: string) =>
        service().update(actor(adminId), user, { phone: '0899999999' }),
    ],
    [
      'a password reset',
      (_booking: string, user: string) => service().resetPassword(actor(adminId), user),
    ],
  ] as const)('no deadlock between closing an account and %s', async (_name, act) => {
    const booking = await createBooking(t.db, { status: 'APPROVED' });
    const user = await createUser(t.db, { email: booking.contactEmail });
    const held = await holdOpen(db, (tx) =>
      tx.select().from(users).where(eq(users.role, 'ADMIN')).for('update'),
    );
    const outcome = outcomeOf(act(booking.id, user.id));
    await waiting(1);
    await held.tx.select().from(users).where(eq(users.id, user.id)).for('update');
    await held.commit();
    expect(await outcome).toBe('ok');
  });

  it('nor with a check-in for the email of an admin', async () => {
    const admin = await createAdmin(t.db);
    const booking = await createBooking(t.db, { status: 'APPROVED', contactEmail: admin.email });
    const held = await holdOpen(db, (tx) =>
      tx.select().from(users).where(eq(users.id, admin.id)).for('update'),
    );
    expect(await outcomeOf(moveIn(booking.id))).toBe('EMAIL_IS_ADMIN');
    await held.commit();
  });
});

it('the time used after a wait is never before the start of the transaction', async () => {
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ ok: boolean }>(sql`SELECT ${currentTime} >= now() AS ok`);
    expect(rows[0]?.ok).toBe(true);
  });
});
