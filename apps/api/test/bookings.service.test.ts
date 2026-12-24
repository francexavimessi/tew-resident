import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bangkokDay, bangkokToday } from '../src/db/clock';
import {
  auditLogs,
  bookings,
  emailVerifications,
  files as filesTable,
  floors,
  notificationDeliveries,
  outboxEvents,
  rooms,
  settings,
  visitRooms,
  visits,
} from '../src/db/schema';
import { blockContact } from '../src/modules/contacts/blocklist.service';
import { findAlternatives } from '../src/modules/bookings/alternatives';
import { confirmBooking } from '../src/modules/bookings/confirm';
import { toBookingError } from '../src/modules/bookings/errors';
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
import { createFilesService, type FilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { createTestApi } from './auth-client';
import { yearFromToday } from './booking-client';
import { useTestDb } from './db';
import {
  addManageLink,
  audits,
  bookingRow,
  day,
  emailSession,
  errorOf,
  events,
  itemSession,
  openLinks,
  outcomeOf,
  roomStatus,
} from './domain';
import {
  createAdmin,
  createBooking,
  createFile,
  createFloor,
  createRoom,
  createRoomType,
  createTenancy,
  createVisit,
} from './factories';
import { jpeg, pdf } from './fixtures/files';
import { assertInvariants } from './invariants';
import { createTestNotifications, TEST_HMAC_KEY, tokenIn } from './mail-capture';
import { BOOKER_EMAIL, createTestVerification, newIp } from './verification-client';

const t = useTestDb();
const PHONE = '0812345678';
const CONTACT = { name: 'สมชาย SENTINEL', email: BOOKER_EMAIL, phone: PHONE };

let adminId: string;
let tomorrow: string;
beforeEach(async () => {
  adminId = (await createAdmin(t.db)).id;
  tomorrow = await day(t.db, 1);
});
afterEach(() => assertInvariants(t.db));

type Web = Extract<NewBooking, { source: 'WEB' }>;
type ByAdmin = Extract<NewBooking, { source: 'ADMIN' }>;
const web = (roomId: string, overrides: Partial<Web> = {}): Web => ({
  source: 'WEB',
  roomId,
  contact: CONTACT,
  moveInDate: tomorrow,
  consentAt: new Date(),
  emailVerifiedAt: new Date(),
  ...overrides,
});
const byAdmin = (roomId: string, overrides: Partial<ByAdmin> = {}): ByAdmin => ({
  source: 'ADMIN',
  roomId,
  adminId,
  contact: CONTACT,
  moveInDate: tomorrow,
  ...overrides,
});
const create = (booking: NewBooking) => t.db.transaction((tx) => book(tx, booking));
const sweep = () => t.db.transaction((tx) => expireStaleHolds(tx));
const endHold = (id: string) =>
  t.db
    .update(bookings)
    .set({ holdExpiresAt: sql`now() - interval '1 minute'` })
    .where(eq(bookings.id, id));

describe('createBooking', () => {
  it('AC-9: holds the room for hold_hours, with a snapshot of the price', async () => {
    await t.db.update(settings).set({ holdHours: 5 });
    const room = await createRoom(t.db, { monthlyRentSatang: 510_000, depositSatang: 700_000 });
    expect(await roomStatus(t.db, room.id)).toBe('AVAILABLE');
    const { id } = await create(web(room.id));
    await t.db.update(rooms).set({ monthlyRentSatang: 990_000, depositSatang: 0 });

    const row = await bookingRow(t.db, id);
    expect(row).toMatchObject({
      status: 'PENDING',
      source: 'WEB',
      roomId: room.id,
      moveInDate: tomorrow,
      contactName: CONTACT.name,
      contactEmail: CONTACT.email,
      contactPhone: PHONE,
      quotedRentSatang: 510_000,
      quotedDepositSatang: 700_000,
      createdByAdminId: null,
      consentAt: expect.any(Date),
      emailVerifiedAt: expect.any(Date),
    });
    expect((row.holdExpiresAt?.getTime() ?? 0) - row.createdAt.getTime()).toBe(5 * 3600_000);
    expect(await roomStatus(t.db, room.id)).toBe('RESERVED');
    expect(await events(t.db, id)).toEqual(['BOOKING_CREATED']);
    expect(await audits(t.db, id)).toEqual([
      {
        action: 'BOOKING_CREATED',
        actorKind: 'BOOKER',
        actorUserId: null,
        data: { source: 'WEB', roomId: room.id },
      },
    ]);
  });

  it('AC-11: one active booking per email, in any letter case, whoever books', async () => {
    const [first, second] = [await createRoom(t.db), await createRoom(t.db)];
    await create(web(first.id, { contact: { ...CONTACT, email: 'A@x.com' } }));
    const contact = { ...CONTACT, email: 'a@X.com' };
    for (const booking of [web(second.id, { contact }), byAdmin(second.id, { contact })]) {
      expect(await errorOf(create(booking))).toMatchObject({
        code: 'ACTIVE_BOOKING_EXISTS',
        message: 'อีเมลนี้มีการจองที่ยังดำเนินการอยู่ 1 รายการ',
      });
    }
    // Also for the same room: that it is taken, by themselves, would be no help.
    expect(await outcomeOf(create(web(first.id, { contact })))).toBe('ACTIVE_BOOKING_EXISTS');
    expect(await roomStatus(t.db, second.id)).toBe('AVAILABLE');
  });

  it('AC-10: refuses a room that is reserved, occupied, closed, archived or unknown', async () => {
    const reserved = await createBooking(t.db);
    const occupied = await createTenancy(t.db);
    const closed = await createRoom(t.db, { isUnderMaintenance: true });
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    const onArchivedFloor = await createRoom(t.db);
    await t.db
      .update(floors)
      .set({ archivedAt: new Date() })
      .where(eq(floors.id, onArchivedFloor.floorId));

    expect(await errorOf(create(web(reserved.roomId)))).toMatchObject({
      code: 'ROOM_NOT_AVAILABLE',
      message: 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น',
    });
    for (const roomId of [
      occupied.roomId,
      closed.id,
      archived.id,
      onArchivedFloor.id,
      '11111111-1111-4111-8111-111111111111',
    ]) {
      expect(await outcomeOf(create(web(roomId)))).toBe('ROOM_NOT_AVAILABLE');
      expect(await outcomeOf(create(byAdmin(roomId)))).toBe('ROOM_NOT_AVAILABLE');
    }
    expect(await t.db.$count(bookings)).toBe(1);
  });

  it('maps the unique indexes by name, for a race that only they decide', async () => {
    const taken = await createBooking(t.db);
    const sameRoom = await createBooking(t.db, { roomId: taken.roomId }).catch((e: unknown) => e);
    expect(toBookingError(sameRoom)).toMatchObject({ code: 'ROOM_NOT_AVAILABLE' });
    const sameEmail = await createBooking(t.db, { contactEmail: taken.contactEmail }).catch(
      (e: unknown) => e,
    );
    expect(toBookingError(sameEmail)).toMatchObject({ code: 'ACTIVE_BOOKING_EXISTS' });
    const other = new Error('something else');
    expect(toBookingError(other)).toBe(other);
  });

  it('AC-14: first ends old holds of the room and of the email, wherever they are', async () => {
    const ofRoom = await createBooking(t.db);
    const ofEmail = await createBooking(t.db, { contactEmail: 'PII-Sentinel@example.test' });
    const unrelated = await createBooking(t.db);
    for (const { id } of [ofRoom, ofEmail, unrelated]) {
      await endHold(id);
      await addManageLink(t.db, id);
    }
    const { id } = await create(web(ofRoom.roomId));

    expect(await bookingRow(t.db, id)).toMatchObject({ status: 'PENDING' });
    for (const old of [ofRoom, ofEmail]) {
      expect(await bookingRow(t.db, old.id)).toMatchObject({
        status: 'EXPIRED',
        expiredAt: expect.any(Date),
      });
      expect(await events(t.db, old.id)).toEqual(['BOOKING_EXPIRED']);
      expect((await audits(t.db, old.id)).map(({ action }) => action)).toEqual(['BOOKING_EXPIRED']);
      expect(await openLinks(t.db, old.id)).toBe(0);
    }
    expect((await bookingRow(t.db, unrelated.id)).status).toBe('PENDING');
  });

  it('an old hold stays as it is when the new booking is refused', async () => {
    const old = await createBooking(t.db);
    await endHold(old.id);
    await t.db.update(rooms).set({ isUnderMaintenance: true }).where(eq(rooms.id, old.roomId));
    expect(await outcomeOf(create(web(old.roomId)))).toBe('ROOM_NOT_AVAILABLE');
    expect((await bookingRow(t.db, old.id)).status).toBe('PENDING');
    expect(await events(t.db, old.id)).toEqual([]);
  });

  it('refuses a day before today in Bangkok, with the reason in the message', async () => {
    const room = await createRoom(t.db);
    const yesterday = await day(t.db, -1);
    for (const moveInDate of [yesterday, '0000-01-01']) {
      const message = 'วันที่จะเข้าพักต้องเป็นวันนี้หรือหลังจากนี้';
      expect(await errorOf(create(web(room.id, { moveInDate })))).toMatchObject({
        code: 'VALIDATION',
        message,
        fields: { moveInDate: message },
      });
      expect(await outcomeOf(create(byAdmin(room.id, { moveInDate })))).toBe('VALIDATION');
    }
    // Both days by the clock of one transaction, so midnight cannot come in between.
    await t.db.transaction(async (tx) => {
      await book(tx, web(room.id, { moveInDate: await bangkokToday(tx) }));
    });
  });

  it('the day changes at midnight in Bangkok, in any time zone of the connection', async () => {
    await t.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL TIME ZONE 'America/Los_Angeles'`);
      const at = async (instant: string) => {
        const { rows } = await tx.execute<{ day: string }>(
          sql`SELECT ${bangkokDay(sql`${instant}::timestamptz`)} AS day`,
        );
        return rows[0]?.day;
      };
      expect(await at('2027-01-04T16:59:59.999Z')).toBe('2027-01-04');
      expect(await at('2027-01-04T17:00:00Z')).toBe('2027-01-05');
    });
  });
});

describe('who may book', () => {
  const block = () =>
    blockContact(t.db, adminId, { kind: 'PHONE', value: PHONE, reason: 'จองแล้วไม่มา' });

  it('AC-53: a blocked contact cannot; an admin can after confirming, and that is audited', async () => {
    await block();
    const room = await createRoom(t.db);
    expect(await outcomeOf(create(web(room.id)))).toBe('CONTACT_BLOCKED');
    // Nothing a booker sends can confirm it.
    const forged = { ...web(room.id), confirmBlocked: true };
    expect(await outcomeOf(create(forged))).toBe('CONTACT_BLOCKED');

    expect(await outcomeOf(create(byAdmin(room.id)))).toBe('CONTACT_BLOCKED');
    const { id } = await create(byAdmin(room.id, { confirmBlocked: true }));
    expect((await audits(t.db, id))[0]?.data).toEqual({
      source: 'ADMIN',
      roomId: room.id,
      confirmedBlocked: true,
    });
  });

  it('AC-49: an admin books without a proven email, a slip or a cooldown', async () => {
    await t.db.update(settings).set({ requireDepositSlip: true });
    await createBooking(t.db, {
      contactEmail: CONTACT.email,
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
      cancelledAt: sql`now()`,
    });
    const room = await createRoom(t.db);
    const { id } = await create(byAdmin(room.id, { adminNote: 'โทรมาจอง', confirmBlocked: true }));
    expect(await bookingRow(t.db, id)).toMatchObject({
      status: 'PENDING',
      source: 'ADMIN',
      createdByAdminId: adminId,
      emailVerifiedAt: null,
      consentAt: null,
      adminNote: 'โทรมาจอง',
    });
    expect(await audits(t.db, id)).toEqual([
      {
        action: 'BOOKING_CREATED',
        actorKind: 'ADMIN',
        actorUserId: adminId,
        // They were not blocked, so there was nothing to confirm.
        data: { source: 'ADMIN', roomId: room.id },
      },
    ]);
  });

  it('AC-51: after cancelling themselves they wait, after the admin cancelled they do not', async () => {
    const room = await createRoom(t.db);
    const first = await create(web(room.id));
    await cancelByBooker(t.db, emailSession(CONTACT.email), first.id);
    const error = await errorOf(create(web(room.id)));
    expect(error.code).toBe('BOOKING_COOLDOWN');
    expect(error.retryAfter).toBeGreaterThan(3500);

    const other = { ...CONTACT, email: 'other@example.test' };
    const second = await create(web(room.id, { contact: other }));
    await approve(t.db, adminId, second.id);
    await adminCancel(t.db, adminId, second.id, 'ห้องไม่พร้อม');
    expect(await outcomeOf(create(web(room.id, { contact: other })))).toBe('ok');
  });

  it('AC-52: the switch asks bookers for a slip', async () => {
    await t.db.update(settings).set({ requireDepositSlip: true });
    const room = await createRoom(t.db);
    expect(await outcomeOf(create(web(room.id)))).toBe('DEPOSIT_SLIP_REQUIRED');
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const { id } = await create(web(room.id, { depositSlipFileId: slip.id }));
    expect((await bookingRow(t.db, id)).depositSlipFileId).toBe(slip.id);
  });
});

describe('AC-56: booking from a visit', () => {
  async function attended(status: 'ATTENDED' | 'CONFIRMED' = 'ATTENDED') {
    const [inVisit, other] = [await createRoom(t.db), await createRoom(t.db)];
    const visit = await createVisit(t.db, { status });
    await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: inVisit.id });
    const fromVisit = (roomId = inVisit.id, confirmBlocked = false) =>
      create({
        source: 'VISIT',
        visitId: visit.id,
        roomId,
        adminId,
        moveInDate: tomorrow,
        confirmBlocked,
      });
    return { visit, inVisit, other, fromVisit };
  }

  it('takes the contact and the consent of the visit, and links both ways', async () => {
    const { visit, inVisit, fromVisit } = await attended();
    const { id } = await fromVisit();
    expect(await bookingRow(t.db, id)).toMatchObject({
      status: 'PENDING',
      source: 'VISIT',
      roomId: inVisit.id,
      visitId: visit.id,
      createdByAdminId: adminId,
      contactName: visit.contactName,
      contactEmail: visit.contactEmail,
      contactPhone: visit.contactPhone,
      consentAt: visit.consentAt,
      emailVerifiedAt: visit.emailVerifiedAt,
    });
    const [after] = await t.db.select().from(visits);
    expect(after).toMatchObject({ bookingId: id, status: 'ATTENDED' });
    expect(await events(t.db, id)).toEqual(['BOOKING_CREATED']);
    // The same rules for the room and the email as everywhere.
    expect(await outcomeOf(fromVisit())).toBe('ACTIVE_BOOKING_EXISTS');
  });

  it('only when they came, only a room of the visit, and not a blocked contact unasked', async () => {
    const early = await attended('CONFIRMED');
    expect(await outcomeOf(early.fromVisit())).toBe('INVALID_TRANSITION');

    const { visit, other, fromVisit } = await attended();
    expect(await outcomeOf(fromVisit(other.id))).toBe('VALIDATION');
    await blockContact(t.db, adminId, { kind: 'EMAIL', value: visit.contactEmail, reason: 'ก' });
    expect(await outcomeOf(fromVisit())).toBe('CONTACT_BLOCKED');
    expect(await outcomeOf(fromVisit(undefined, true))).toBe('ok');

    const unknown = { source: 'VISIT', visitId: adminId, roomId: other.id, adminId } as const;
    expect(await outcomeOf(create({ ...unknown, moveInDate: tomorrow }))).toBe('NOT_FOUND');
  });
});

describe('what the booker does', () => {
  it('AC-12: cancels a PENDING booking of their own', async () => {
    const booking = await createBooking(t.db);
    await addManageLink(t.db, booking.id);
    for (const stranger of [
      emailSession('x@example.test'),
      itemSession(booking.contactEmail, adminId),
    ]) {
      expect(await outcomeOf(cancelByBooker(t.db, stranger, booking.id))).toBe('NOT_FOUND');
    }
    await cancelByBooker(t.db, itemSession(booking.contactEmail, booking.id), booking.id);
    expect(await bookingRow(t.db, booking.id)).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
      cancelledAt: expect.any(Date),
    });
    expect(await roomStatus(t.db, booking.roomId)).toBe('AVAILABLE');
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_CANCELLED_BY_BOOKER']);
    expect(await audits(t.db, booking.id)).toMatchObject([
      { action: 'BOOKING_CANCELLED', actorKind: 'BOOKER' },
    ]);
    expect(await openLinks(t.db, booking.id)).toBe(0);
  });

  it('AC-14: cannot cancel once the hold has ended, swept or not: it expires, without cooldown', async () => {
    const booking = await createBooking(t.db);
    const session = emailSession(booking.contactEmail);
    await endHold(booking.id);
    expect(await outcomeOf(cancelByBooker(t.db, session, booking.id))).toBe('HOLD_EXPIRED');
    expect(await bookingRow(t.db, booking.id)).toMatchObject({
      status: 'PENDING',
      cancelledBy: null,
    });
    await sweep();
    expect(await outcomeOf(cancelByBooker(t.db, session, booking.id))).toBe('HOLD_EXPIRED');
    expect((await bookingRow(t.db, booking.id)).status).toBe('EXPIRED');
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_EXPIRED']);
  });

  it.each(['APPROVED', 'REJECTED', 'CANCELLED', 'CHECKED_IN'] as const)(
    'cannot cancel one that is %s',
    async (status) => {
      const booking = await createBooking(t.db, { status, rejectReason: 'ก' });
      const session = emailSession(booking.contactEmail);
      expect(await outcomeOf(cancelByBooker(t.db, session, booking.id))).toBe('INVALID_TRANSITION');
      expect((await bookingRow(t.db, booking.id)).status).toBe(status);
      expect(await events(t.db, booking.id)).toEqual([]);
    },
  );

  describe('the deposit slip', () => {
    let root: string;
    let files: FilesService;
    const log = { warn: vi.fn() };
    const attach = async (id: string, email: string, data?: Buffer) =>
      attachDepositSlip(
        { db: t.db, files, log, hmacKey: TEST_HMAC_KEY },
        emailSession(email),
        id,
        data ?? pdf(),
      );
    const stored = async () =>
      (await readdir(root, { recursive: true, withFileTypes: true })).filter(
        (e) => e.isFile() && !e.parentPath.endsWith('/databases'),
      );

    beforeEach(async () => {
      log.warn.mockClear();
      root = await mkdtemp(path.join(tmpdir(), 'tew-slips-test-'));
      files = createFilesService({ db: t.db, storage: createLocalStorageDriver(root) });
    });
    afterEach(() => rm(root, { recursive: true, force: true }));

    it('AC-12: is attached, and a new one replaces and deletes the old', async () => {
      const { id, contactEmail } = await createBooking(t.db);
      await attach(id, contactEmail);
      const first = (await bookingRow(t.db, id)).depositSlipFileId;
      await attach(id, contactEmail, await jpeg({ width: 200, height: 100 }));
      const second = (await bookingRow(t.db, id)).depositSlipFileId;
      expect(second).not.toBe(first);
      expect(
        await t.db.select({ id: filesTable.id, kind: filesTable.kind }).from(filesTable),
      ).toEqual([{ id: second, kind: 'DEPOSIT_SLIP' }]);
      expect(await stored()).toHaveLength(1);
      expect(await events(t.db, id)).toEqual(['DEPOSIT_SLIP_UPLOADED', 'DEPOSIT_SLIP_UPLOADED']);
      expect((await audits(t.db, id)).map(({ action, data }) => [action, data])).toEqual([
        ['DEPOSIT_SLIP_ATTACHED', { replaced: false }],
        ['DEPOSIT_SLIP_ATTACHED', { replaced: true }],
      ]);
    });

    it('is refused for a stranger, a decided booking and an ended hold, and leaves no file', async () => {
      const mine = await createBooking(t.db);
      expect(await outcomeOf(attach(mine.id, 'x@example.test'))).toBe('NOT_FOUND');
      const approved = await createBooking(t.db, { status: 'APPROVED' });
      expect(await outcomeOf(attach(approved.id, approved.contactEmail))).toBe(
        'INVALID_TRANSITION',
      );
      await endHold(mine.id);
      expect(await outcomeOf(attach(mine.id, mine.contactEmail))).toBe('HOLD_EXPIRED');
      await sweep();
      expect(await outcomeOf(attach(mine.id, mine.contactEmail))).toBe('HOLD_EXPIRED');
      expect(await t.db.$count(filesTable)).toBe(0);
      expect(await stored()).toEqual([]);
    });

    it('deletes the new file when the booking is decided during the upload', async () => {
      const booking = await createBooking(t.db);
      const real = files;
      files = {
        ...real,
        upload: async (request) => {
          const row = await real.upload(request);
          await approve(t.db, adminId, booking.id);
          return row;
        },
      };
      expect(await outcomeOf(attach(booking.id, booking.contactEmail))).toBe('INVALID_TRANSITION');
      expect(await t.db.$count(filesTable)).toBe(0);
      expect(await stored()).toEqual([]);
    });

    it('is attached even if the old file cannot be deleted; that is logged', async () => {
      const { id, contactEmail } = await createBooking(t.db);
      await attach(id, contactEmail);
      const first = (await bookingRow(t.db, id)).depositSlipFileId;
      files = { ...files, deleteFile: () => Promise.reject(new Error('disk')) };
      await attach(id, contactEmail);
      expect((await bookingRow(t.db, id)).depositSlipFileId).not.toBe(first);
      expect(log.warn).toHaveBeenCalledTimes(1);
      // Nothing refers to it any more, which is how housekeeping (T24) finds it.
      expect(await t.db.$count(filesTable)).toBe(2);
    });
  });
});

describe('what the admin decides', () => {
  it('AC-13: approves a PENDING booking once', async () => {
    const booking = await createBooking(t.db);
    await addManageLink(t.db, booking.id);
    await approve(t.db, adminId, booking.id);
    expect(await bookingRow(t.db, booking.id)).toMatchObject({
      status: 'APPROVED',
      decidedBy: adminId,
      decidedAt: expect.any(Date),
    });
    expect(await roomStatus(t.db, booking.roomId)).toBe('RESERVED');
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_APPROVED']);
    expect(await audits(t.db, booking.id)).toMatchObject([
      { action: 'BOOKING_APPROVED', actorKind: 'ADMIN', actorUserId: adminId },
    ]);
    expect(await openLinks(t.db, booking.id)).toBe(1);
    expect(await errorOf(approve(t.db, adminId, booking.id))).toMatchObject({
      code: 'INVALID_TRANSITION',
      message: 'การจองนี้ได้รับอนุมัติแล้ว จึงทำรายการนี้ไม่ได้',
    });
    expect(await outcomeOf(approve(t.db, adminId, adminId))).toBe('NOT_FOUND');
  });

  it('AC-14: cannot approve once the hold has ended, swept or not', async () => {
    const booking = await createBooking(t.db);
    await endHold(booking.id);
    expect(await outcomeOf(approve(t.db, adminId, booking.id))).toBe('HOLD_EXPIRED');
    expect((await bookingRow(t.db, booking.id)).status).toBe('PENDING');
    await sweep();
    expect(await outcomeOf(approve(t.db, adminId, booking.id))).toBe('HOLD_EXPIRED');
    expect(await events(t.db, booking.id)).toEqual(['BOOKING_EXPIRED']);
  });

  it.each([
    ['reject', reject, 'PENDING', 'REJECTED', 'BOOKING_REJECTED'],
    ['cancel', adminCancel, 'APPROVED', 'CANCELLED', 'BOOKING_CANCELLED_BY_ADMIN'],
  ] as const)(
    'AC-13: can %s with a reason, which the booker reads',
    async (_name, end, from, to, event) => {
      const booking = await createBooking(t.db, { status: from });
      await addManageLink(t.db, booking.id);
      for (const reason of ['', '  ']) {
        const error = await errorOf(end(t.db, adminId, booking.id, reason));
        expect(error).toMatchObject({ code: 'VALIDATION', fields: { reason: error.message } });
      }
      expect((await bookingRow(t.db, booking.id)).status).toBe(from);

      await end(t.db, adminId, booking.id, ' ห้องไม่พร้อม ');
      const row = await bookingRow(t.db, booking.id);
      expect(row.status).toBe(to);
      expect(row.rejectReason ?? row.cancelReason).toBe('ห้องไม่พร้อม');
      if (to === 'REJECTED') expect(row).toMatchObject({ decidedBy: adminId });
      else expect(row).toMatchObject({ cancelledBy: 'ADMIN', cancelledAt: expect.any(Date) });
      expect(await roomStatus(t.db, booking.roomId)).toBe('AVAILABLE');
      expect(await events(t.db, booking.id)).toEqual([event]);
      const audit = await audits(t.db, booking.id);
      expect(audit).toMatchObject([{ actorKind: 'ADMIN', actorUserId: adminId }]);
      expect(JSON.stringify(audit)).not.toContain('ห้องไม่พร้อม');
      expect(await openLinks(t.db, booking.id)).toBe(0);
      expect(await outcomeOf(end(t.db, adminId, booking.id, 'ก'))).toBe('INVALID_TRANSITION');

      const n = createTestNotifications(t.db);
      await n.runOnce();
      expect(n.mail.to(booking.contactEmail).at(-1)?.text).toContain('ห้องไม่พร้อม');
    },
  );

  it('rejects PENDING bookings and cancels APPROVED ones, not the other way round', async () => {
    const [pending, approved] = [
      await createBooking(t.db),
      await createBooking(t.db, { status: 'APPROVED' }),
    ];
    expect(await outcomeOf(adminCancel(t.db, adminId, pending.id, 'ก'))).toBe('INVALID_TRANSITION');
    expect(await outcomeOf(reject(t.db, adminId, approved.id, 'ก'))).toBe('INVALID_TRANSITION');
  });

  it('closes and opens a room that nobody has', async () => {
    const room = await createRoom(t.db);
    await setMaintenance(t.db, adminId, room.id, true);
    await setMaintenance(t.db, adminId, room.id, true);
    expect(await roomStatus(t.db, room.id)).toBe('MAINTENANCE');
    await setMaintenance(t.db, adminId, room.id, false);
    expect(await roomStatus(t.db, room.id)).toBe('AVAILABLE');
    const changes = await audits(t.db, room.id);
    expect(changes.map(({ action, data }) => [action, data])).toEqual([
      ['ROOM_MAINTENANCE_SET', { on: true }],
      ['ROOM_MAINTENANCE_SET', { on: false }],
    ]);

    const [reserved, occupied] = [await createBooking(t.db), await createTenancy(t.db)];
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    for (const on of [true, false]) {
      for (const { roomId } of [reserved, occupied]) {
        expect(await outcomeOf(setMaintenance(t.db, adminId, roomId, on))).toBe(
          'INVALID_TRANSITION',
        );
      }
      expect(await outcomeOf(setMaintenance(t.db, adminId, archived.id, on))).toBe('NOT_FOUND');
      expect(await outcomeOf(setMaintenance(t.db, adminId, adminId, on))).toBe('NOT_FOUND');
    }
    // A hold that is over does not keep the room, and is over for good once the room is closed.
    await endHold(reserved.id);
    await setMaintenance(t.db, adminId, reserved.roomId, true);
    expect((await bookingRow(t.db, reserved.id)).status).toBe('EXPIRED');
  });
});

describe('AC-14: expireStaleHolds', () => {
  it('ends PENDING bookings whose hold is over, once', async () => {
    const [stale, second, fresh, approved] = [
      await createBooking(t.db),
      await createBooking(t.db),
      await createBooking(t.db),
      await createBooking(t.db, { status: 'APPROVED' }),
    ];
    for (const { id } of [stale, second, approved]) await endHold(id);
    await addManageLink(t.db, stale.id);
    await t.db.update(bookings).set({ updatedAt: new Date('2026-01-01') });

    expect((await sweep()).sort()).toEqual([stale.id, second.id].sort());
    expect(await sweep()).toEqual([]);
    const row = await bookingRow(t.db, stale.id);
    expect(row).toMatchObject({ status: 'EXPIRED', expiredAt: expect.any(Date) });
    // The sitemap shows when a room last changed.
    expect(row.updatedAt.getTime()).toBeGreaterThan(Date.parse('2026-12-01'));
    expect(await roomStatus(t.db, stale.roomId)).toBe('AVAILABLE');
    expect(await events(t.db, stale.id)).toEqual(['BOOKING_EXPIRED']);
    expect(await audits(t.db, stale.id)).toEqual([
      {
        action: 'BOOKING_EXPIRED',
        actorKind: 'SYSTEM',
        actorUserId: null,
        data: { roomId: stale.roomId },
      },
    ]);
    expect(await openLinks(t.db, stale.id)).toBe(0);
    expect((await bookingRow(t.db, fresh.id)).status).toBe('PENDING');
    expect((await bookingRow(t.db, approved.id)).status).toBe('APPROVED');
  });
});

describe('the day to move in, for all three sources', () => {
  it('is at most one year ahead', async () => {
    const [last, tooLate] = [await yearFromToday(t.db), await yearFromToday(t.db, 1)];
    const visit = await createVisit(t.db, {
      status: 'ATTENDED',
      contactEmail: 'visitor@example.test',
    });
    const seen = await createRoom(t.db);
    await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: seen.id });
    const contact = { ...CONTACT, email: 'other@example.test' };
    const [first, second] = [await createRoom(t.db), await createRoom(t.db)];
    const on = (moveInDate: string): NewBooking[] => [
      web(first.id, { moveInDate }),
      byAdmin(second.id, { moveInDate, contact }),
      { source: 'VISIT', visitId: visit.id, roomId: seen.id, adminId, moveInDate },
    ];
    for (const booking of on(tooLate)) {
      const error = await errorOf(create(booking));
      expect(error).toMatchObject({ code: 'VALIDATION', fields: { moveInDate: error.message } });
      expect(error.message).toMatch(/1 ปี.*ค\.ศ\./);
    }
    for (const booking of on(last)) expect(await outcomeOf(create(booking))).toBe('ok');
  });
});

describe('the BOOKING handler', () => {
  const service = () => createTestVerification(t.db, { BOOKING: confirmBooking });

  async function requested(
    v: ReturnType<typeof service>,
    roomId: string,
    overrides: { moveInDate?: string; depositSlipFileId?: string } = {},
  ) {
    const { moveInDate = tomorrow, depositSlipFileId } = overrides;
    const { verificationId: id } = await v.service.createRequest({
      purpose: 'BOOKING',
      email: BOOKER_EMAIL,
      ip: newIp(),
      payload: { roomId, moveInDate, contactName: CONTACT.name, contactPhone: PHONE },
      ...(depositSlipFileId === undefined ? {} : { depositSlipFileId }),
    });
    return { id, ...(await v.readMail()) };
  }

  it('AC-9: the room is free until the email is proven, then reserved', async () => {
    const room = await createRoom(t.db);
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const v = service();
    const { id, code } = await requested(v, room.id, { depositSlipFileId: slip.id });
    expect(await roomStatus(t.db, room.id)).toBe('AVAILABLE');
    expect(await t.db.$count(bookings)).toBe(0);
    const [request] = await t.db.select().from(emailVerifications);

    const { result } = await v.service.confirmCode(id, code);
    expect(result).toEqual({ outcome: 'BOOKING_CREATED', bookingId: expect.any(String) });
    const row = await bookingRow(t.db, result.bookingId ?? '');
    expect(row).toMatchObject({
      status: 'PENDING',
      source: 'WEB',
      contactEmail: BOOKER_EMAIL,
      depositSlipFileId: slip.id,
      consentAt: request?.createdAt,
    });
    expect(await roomStatus(t.db, room.id)).toBe('RESERVED');

    await v.notifications.runOnce();
    const receipt = v.notifications.mail.to(BOOKER_EMAIL).at(-1);
    expect(tokenIn(receipt)).toBeTruthy();
  });

  it('is what the app does by default', async () => {
    const room = await createRoom(t.db);
    const { id, code } = await requested(service(), room.id);
    const api = createTestApi(t.db);
    const res = await api.request({
      method: 'POST',
      url: `/api/public/verifications/${id}/confirm`,
      body: { code },
    });
    await api.app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ data: { outcome: 'BOOKING_CREATED' } });
    expect(await roomStatus(t.db, room.id)).toBe('RESERVED');
  });

  it('AC-9: refused with rooms to book instead, and they go on without a new code', async () => {
    const type = await createRoomType(t.db);
    const wanted = await createRoom(t.db, { roomTypeId: type.id });
    const others = [];
    for (let n = 0; n < 7; n += 1) others.push(await createRoom(t.db));
    const sameType = await createRoom(t.db, { roomTypeId: type.id });
    const notFree = [
      await createRoom(t.db, { roomTypeId: type.id, isUnderMaintenance: true }),
      await createRoom(t.db, { roomTypeId: type.id, archivedAt: new Date() }),
    ].map(({ number }) => number);
    const taken = await createRoom(t.db, { roomTypeId: type.id });
    await createBooking(t.db, { roomId: taken.id });
    const lived = await createRoom(t.db, { roomTypeId: type.id });
    await createTenancy(t.db, { roomId: lived.id });

    const v = service();
    const { id, code } = await requested(v, wanted.id);
    await createBooking(t.db, { roomId: wanted.id });
    const { result, session } = await v.service.confirmCode(id, code);

    expect(result).toMatchObject({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น',
    });
    const numbers = (result.alternatives ?? []).map(({ number }) => number);
    expect(numbers).toHaveLength(6);
    expect(numbers[0]).toBe(sameType.number);
    for (const number of [...notFree, taken.number, lived.number, wanted.number]) {
      expect(numbers).not.toContain(number);
    }
    expect(result.alternatives?.every(({ status }) => status === 'AVAILABLE')).toBe(true);
    expect(session?.scope).toBe('EMAIL');
    expect((await t.db.select().from(emailVerifications))[0]).toMatchObject({
      outcome: 'ROOM_NOT_AVAILABLE',
      consumedAt: expect.any(Date),
      payload: null,
    });
  });

  it('AC-9: also when the room was archived or deleted in the meantime', async () => {
    const free = await createRoom(t.db);
    for (const vanish of [
      (id: string) => t.db.update(rooms).set({ archivedAt: new Date() }).where(eq(rooms.id, id)),
      (id: string) => t.db.delete(rooms).where(eq(rooms.id, id)),
    ]) {
      const room = await createRoom(t.db);
      const v = service();
      const { id, code } = await requested(v, room.id);
      await vanish(room.id);
      const { result } = await v.service.confirmCode(id, code);
      expect(result.outcome).toBe('ROOM_NOT_AVAILABLE');
      expect(result.alternatives?.map(({ number }) => number)).toEqual([free.number]);
      await t.db.delete(emailVerifications);
    }
  });

  it('offers no rooms for other refusals, which say what is wrong', async () => {
    const room = await createRoom(t.db);
    const v = service();
    const { id, code } = await requested(v, room.id, { moveInDate: await day(t.db, -1) });
    const { result, session } = await v.service.confirmCode(id, code);
    expect(result).toEqual({
      outcome: 'VALIDATION',
      message: 'วันที่จะเข้าพักต้องเป็นวันนี้หรือหลังจากนี้',
    });
    expect(session).not.toBeNull();
  });

  it('a refused booking undoes the end of an old hold', async () => {
    const old = await createBooking(t.db, { contactEmail: BOOKER_EMAIL });
    await endHold(old.id);
    const v = service();
    const { id, code } = await requested(v, (await createTenancy(t.db)).roomId);
    expect((await v.service.confirmCode(id, code)).result.outcome).toBe('ROOM_NOT_AVAILABLE');
    expect((await bookingRow(t.db, old.id)).status).toBe('PENDING');
  });
});

it('findAlternatives: rooms of the same type first, then from the top floor', async () => {
  const type = await createRoomType(t.db);
  const [low, high] = [
    await createFloor(t.db, { number: 30_001 }),
    await createFloor(t.db, { number: 30_002 }),
  ];
  const wanted = await createRoom(t.db, { roomTypeId: type.id, floorId: low.id });
  const [other, same] = [
    await createRoom(t.db, { floorId: high.id }),
    await createRoom(t.db, { floorId: low.id, roomTypeId: type.id }),
  ];
  const found = await findAlternatives(t.db, wanted.id);
  expect(found.map(({ number }) => number)).toEqual([same.number, other.number]);
});

it('AC-32/AC-47: a failing email does not undo what was done', async () => {
  const booking = await createBooking(t.db);
  await approve(t.db, adminId, booking.id);
  const n = createTestNotifications(t.db);
  n.mail.failWith(new Error('no mail today'));
  await n.runOnce();
  expect(await t.db.select().from(notificationDeliveries)).toMatchObject([
    { channel: 'email-booker', status: 'PENDING', attempts: 1 },
  ]);
  expect((await bookingRow(t.db, booking.id)).status).toBe('APPROVED');
});

it('no contact detail reaches the audit log or the outbox', async () => {
  const room = await createRoom(t.db);
  const { id } = await create(web(room.id));
  await approve(t.db, adminId, id);
  await adminCancel(t.db, adminId, id, 'เหตุผล-SENTINEL');
  const written = JSON.stringify([
    await t.db.select().from(auditLogs),
    await t.db.select().from(outboxEvents),
  ]);
  expect(written).not.toMatch(/sentinel/i);
  expect(written).not.toContain(PHONE);
});
