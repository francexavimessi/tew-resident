import { chmod } from 'node:fs/promises';
import path from 'node:path';

import type { ArchivedItems } from '@tew-resident/shared/schemas/rooms';
import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import type { Transaction } from '../src/db/client';
import { lockRoom } from '../src/db/room-lock';
import {
  amenities,
  auditLogs,
  bookings,
  files,
  floors,
  outboxEvents,
  photos,
  roomAmenities,
  rooms,
  tenancies,
  visitRooms,
} from '../src/db/schema';
import { createBooking as book } from '../src/modules/bookings/service';
import { createFilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { errorOf, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { bookingRow, day, holdOpen, outcomeOf, pause, releaseHeld, untilBlockedBy } from './domain';
import {
  createAmenity,
  createBooking,
  createFloor,
  createRoom,
  createRoomType,
  createTenancy,
  createVisit,
  type Room,
} from './factories';
import { png } from './fixtures/files';
import { assertInvariants } from './invariants';
import { reportOf, resultsOf, roomClient, UNKNOWN } from './room-client';

const t = useTestDb();
const client = useAdminApi(t);
const api = roomClient(client);
afterEach(async () => {
  await releaseHeld();
  await assertInvariants(t.db);
});

const past = sql`now() - interval '1 hour'`;
const remove = (id: string) => client.send('DELETE', `/api/admin/rooms/${id}`);
const removeFloor = (id: string) => client.send('DELETE', `/api/admin/floors/${id}`);
const restoreFloor = (id: string) => client.send('POST', `/api/admin/floors/${id}/restore`);
const archived = () => client.ok<ArchivedItems>('GET', '/api/admin/rooms/archived');
const roomRow = async (id: string) =>
  (await t.db.select().from(rooms).where(eq(rooms.id, id))).at(0);
const floorRow = async (id: string) =>
  (await t.db.select().from(floors).where(eq(floors.id, id))).at(0);
const audited = async () => (await client.audit()).map(({ action }) => action).sort();

async function addPhoto(roomId: string) {
  const service = createFilesService({
    db: t.db,
    storage: createLocalStorageDriver(client.uploads),
  });
  const file = await service.upload({
    kind: 'ROOM_PHOTO',
    data: await png({ width: 20, height: 15 }),
  });
  await t.db.insert(photos).values({ roomId, fileId: file.id, isCover: true });
  return file;
}

/** A room that was once in a viewing. */
async function visited(room: Room) {
  const visit = await createVisit(t.db, { status: 'CANCELLED' });
  await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
}

/** One room of each kind on one floor. */
async function mixedFloor() {
  const floor = await createFloor(t.db, { number: 3 });
  const on = (number: string) => createRoom(t.db, { floorId: floor.id, number });
  const [plain, booked, seen, stale] = [
    await on('301'),
    await on('302'),
    await on('303'),
    await on('304'),
  ];
  await createBooking(t.db, { roomId: booked.id, status: 'CANCELLED' });
  await visited(seen);
  const ended = await createBooking(t.db, { roomId: stale.id, holdExpiresAt: past });
  return { floor, plain, booked, seen, stale, ended, on };
}

describe('removing rooms (AC-39)', () => {
  it('deletes a room without history for good, with its photos and their files', async () => {
    const room = await createRoom(t.db);
    await addPhoto(room.id);
    expect(await client.stored()).toHaveLength(1);
    expect((await remove(room.id)).json()).toEqual({ data: { result: 'DELETED' } });
    expect(await roomRow(room.id)).toBeUndefined();
    expect(await t.db.$count(files)).toBe(0);
    expect(await client.stored()).toEqual([]);
    expect(await client.audit()).toMatchObject([
      { action: 'ROOM_DELETED', entity: 'room', entityId: room.id },
    ]);
    expect((await remove(room.id)).statusCode).toBe(404);
  });

  it('archives rooms with a booking, a tenancy or a viewing in the past, and keeps it all', async () => {
    const { plain, booked, seen, stale, ended, on } = await mixedFloor();
    const left = await on('305');
    await createTenancy(t.db, { roomId: left.id, status: 'ENDED', endDate: '2027-02-01' });
    const photo = await addPhoto(booked.id);
    expect((await api.site()).summary).toEqual({ availableCount: 5, totalCount: 5 });

    const ids = [plain, booked, seen, stale, left].map(({ id }) => id);
    const report = reportOf(await api.remove(ids));
    expect(resultsOf(report)).toEqual({
      ...{ 301: 'DELETED', 302: 'ARCHIVED', 303: 'ARCHIVED', 304: 'ARCHIVED', 305: 'ARCHIVED' },
    });
    expect((await api.site()).summary).toEqual({ availableCount: 0, totalCount: 0 });
    expect((await client.send('GET', '/api/public/rooms/302')).statusCode).toBe(404);
    expect(await t.db.$count(bookings)).toBe(2);
    expect(await t.db.$count(tenancies)).toBe(1);
    expect(await t.db.$count(visitRooms)).toBe(1);
    expect(await client.stored()).toEqual([photo.storageKey]);
    // The hold that had ended is over now, and the booker is told.
    expect(await bookingRow(t.db, ended.id)).toMatchObject({ status: 'EXPIRED' });
    expect((await archived()).rooms.map(({ number }) => number).sort()).toEqual([
      ...['302', '303', '304', '305'],
    ]);
    // Again changes nothing.
    const before = await audited();
    expect((await remove(booked.id)).json()).toEqual({ data: { result: 'ARCHIVED' } });
    expect(await audited()).toEqual(before);
  });

  it('removes nothing when one room is in use, and says which and why', async () => {
    const { plain, booked, ended } = await mixedFloor();
    const file = await addPhoto(plain.id);
    const pending = await createBooking(t.db, {
      roomId: (await createRoom(t.db, { number: '401' })).id,
    });
    const approved = await createBooking(t.db, { status: 'APPROVED' });
    const lived = await createTenancy(t.db);
    const ids = [plain.id, booked.id, ended.roomId, pending.roomId, approved.roomId, lived.roomId];
    const before = await t.db.select().from(rooms).orderBy(rooms.id);

    const preview = await api.remove(ids, true);
    expect(preview.statusCode).toBe(200);
    const report = reportOf(preview);
    expect(report).toMatchObject({ dryRun: true, canRemove: false, floors: [] });
    expect(Object.fromEntries(report.rooms.map(({ id, blocker }) => [id, blocker]))).toEqual({
      ...{ [plain.id]: null, [booked.id]: null, [ended.roomId]: null },
      [pending.roomId]: 'PENDING_BOOKING',
      [approved.roomId]: 'APPROVED_BOOKING',
      [lived.roomId]: 'ACTIVE_TENANCY',
    });

    const res = await api.remove(ids);
    const { fields, ...error } = errorOf(res);
    expect(error).toEqual({ status: 409, code: 'ROOM_IN_USE' });
    expect(fields.sort()).toEqual([pending.roomId, approved.roomId, lived.roomId].sort());
    expect(res.json<{ error: { message: string } }>().error.message).toContain('401');
    expect(errorOf(await remove(pending.roomId)).code).toBe('ROOM_IN_USE');

    expect(await t.db.select().from(rooms).orderBy(rooms.id)).toEqual(before);
    expect(await client.stored()).toEqual([file.storageKey]);
    expect(await client.audit()).toEqual([]);
    expect((await bookingRow(t.db, ended.id)).status).toBe('PENDING');
  });

  it('dryRun tells what would happen, and leaves no trace', async () => {
    const { floor, plain, booked, seen, stale } = await mixedFloor();
    const file = await addPhoto(plain.id);
    const everything = async () => ({
      rooms: await t.db.select().from(rooms).orderBy(rooms.id),
      floors: await t.db.select().from(floors),
      bookings: await t.db.select().from(bookings).orderBy(bookings.id),
      photos: await t.db.select().from(photos),
      files: await t.db.select().from(files),
      audits: await t.db.select().from(auditLogs),
      events: await t.db.select().from(outboxEvents),
      stored: await client.stored(),
    });
    const before = await everything();
    expect(before.stored).toEqual([file.storageKey]);
    const ids = [plain, booked, seen, stale].map(({ id }) => id);
    const expected = { 301: 'DELETED', 302: 'ARCHIVED', 303: 'ARCHIVED', 304: 'ARCHIVED' };
    const ofRooms = reportOf(await api.remove(ids, true));
    const ofFloor = reportOf(await api.removeFloors([floor.id], true));
    expect(resultsOf(ofRooms)).toEqual(expected);
    expect(resultsOf(ofFloor)).toEqual(expected);
    expect(ofFloor).toMatchObject({ canRemove: true, floors: [{ result: 'ARCHIVED' }] });
    expect(await everything()).toEqual(before);

    // And that is what happens.
    const { rooms: done } = reportOf(await api.remove(ids));
    expect(done).toEqual(ofRooms.rooms);
  });

  it('refuses the whole list when a room is gone, and a list that makes no sense', async () => {
    const room = await createRoom(t.db);
    expect(errorOf(await api.remove([room.id, UNKNOWN]))).toMatchObject({ code: 'NOT_FOUND' });
    expect(await roomRow(room.id)).toBeDefined();
    for (const body of [
      ...[{}, { roomIds: [] }, { roomIds: ['x'] }, { roomIds: [room.id], dryRun: 'no' }],
      ...[{ roomIds: [room.id], force: true }, { roomIds: Array<string>(201).fill(room.id) }],
    ]) {
      const res = await client.send('POST', '/api/admin/rooms/remove', body);
      expect(errorOf(res)).toMatchObject({ status: 400, code: 'VALIDATION' });
    }
    expect((await remove('x')).statusCode).toBe(404);
    expect(await roomRow(room.id)).toBeDefined();
  });

  it('succeeds when a file cannot be deleted', async () => {
    const room = await createRoom(t.db);
    const file = await addPhoto(room.id);
    const folder = path.dirname(path.join(client.uploads, file.storageKey));
    await chmod(folder, 0o500);
    try {
      expect((await remove(room.id)).json()).toEqual({ data: { result: 'DELETED' } });
    } finally {
      await chmod(folder, 0o700);
    }
    expect(await roomRow(room.id)).toBeUndefined();
    expect(client.api.logs()).toContain('stored file not removed');
  });
});

describe('removing floors (AC-39)', () => {
  it('deletes an empty floor and one whose rooms all go; archives one that keeps a room', async () => {
    const [empty, plain] = [await createFloor(t.db), await createFloor(t.db)];
    await createRoom(t.db, { floorId: plain.id });
    const { floor: mixed } = await mixedFloor();
    const old = await createFloor(t.db);
    await createRoom(t.db, { floorId: old.id, archivedAt: new Date() });

    expect((await removeFloor(empty.id)).json()).toEqual({ data: { result: 'DELETED' } });
    const report = reportOf(await api.removeFloors([plain.id, mixed.id, old.id]));
    expect(Object.fromEntries(report.floors.map(({ id, result }) => [id, result]))).toEqual({
      ...{ [plain.id]: 'DELETED', [mixed.id]: 'ARCHIVED', [old.id]: 'ARCHIVED' },
    });
    expect(report.rooms).toHaveLength(5);
    expect((await api.site()).floors).toEqual([]);
    expect(await t.db.$count(floors)).toBe(2);
    expect((await removeFloor(mixed.id)).json()).toEqual({ data: { result: 'ARCHIVED' } });
    expect((await removeFloor(empty.id)).statusCode).toBe(404);
    expect((await audited()).filter((action) => action.startsWith('FLOOR'))).toEqual([
      ...['FLOOR_ARCHIVED', 'FLOOR_ARCHIVED', 'FLOOR_DELETED', 'FLOOR_DELETED'],
    ]);
  });

  it('removes nothing when one room of one floor is in use', async () => {
    const free = await createFloor(t.db);
    const { floor, plain, on } = await mixedFloor();
    await createBooking(t.db, { roomId: (await on('309')).id });
    const report = reportOf(await api.removeFloors([free.id, floor.id], true));
    expect(report.canRemove).toBe(false);
    expect(Object.fromEntries(report.floors.map(({ id, result }) => [id, result]))).toEqual({
      ...{ [free.id]: 'DELETED', [floor.id]: 'BLOCKED' },
    });
    expect(errorOf(await api.removeFloors([free.id, floor.id])).code).toBe('ROOM_IN_USE');
    expect(errorOf(await removeFloor(floor.id)).code).toBe('ROOM_IN_USE');
    expect(await t.db.$count(floors)).toBe(2);
    expect(await roomRow(plain.id)).toMatchObject({ archivedAt: null });
  });
});

describe('restoring (AC-39)', () => {
  const inPast = new Date('2026-01-01');

  it('brings a room back, with its archived floor, and shows it at once', async () => {
    const { floor, booked } = await mixedFloor();
    await removeFloor(floor.id);
    const list = await archived();
    expect(list.floors).toMatchObject([{ id: floor.id, number: 3 }]);
    expect(list.rooms.find(({ id }) => id === booked.id)).toEqual({
      id: booked.id,
      number: '302',
      floor: { id: floor.id, number: 3, label: floor.label, archived: true },
      typeName: expect.any(String),
      archivedAt: expect.any(String),
    });
    const res = await api.restore(booked.id);
    expect(res.json()).toMatchObject({ data: { status: 'AVAILABLE', archivedAt: null } });
    expect((await api.site()).floors).toMatchObject([{ number: 3, totalCount: 1 }]);
    expect(await audited()).toEqual(expect.arrayContaining(['FLOOR_RESTORED', 'ROOM_RESTORED']));
    // Again changes nothing.
    const before = await audited();
    expect((await api.restore(booked.id)).statusCode).toBe(200);
    expect(await audited()).toEqual(before);
  });

  it('brings a floor back without its rooms', async () => {
    const { floor } = await mixedFloor();
    await removeFloor(floor.id);
    expect((await restoreFloor(floor.id)).json()).toEqual({
      data: { id: floor.id, number: 3, label: floor.label },
    });
    expect((await api.site()).floors).toMatchObject([{ number: 3, totalCount: 0 }]);
    expect((await archived()).rooms).toHaveLength(3);
  });

  it('refuses a number that was taken meanwhile, of the room or of its floor', async () => {
    const floor = await createFloor(t.db, { number: 3 });
    const old = await createRoom(t.db, { floorId: floor.id, number: 'A1', archivedAt: inPast });
    await createRoom(t.db, { floorId: floor.id, number: 'a1' });
    expect(errorOf(await api.restore(old.id))).toMatchObject({
      ...{ status: 409, code: 'DUPLICATE_ROOM_NUMBER' },
    });
    expect((await roomRow(old.id))?.archivedAt).toEqual(inPast);

    const gone = await createFloor(t.db, { number: 3, archivedAt: inPast });
    const upstairs = await createRoom(t.db, { floorId: gone.id, archivedAt: inPast });
    for (const res of [await api.restore(upstairs.id), await restoreFloor(gone.id)]) {
      expect(errorOf(res)).toMatchObject({ status: 409, code: 'DUPLICATE_FLOOR_NUMBER' });
    }
    expect((await roomRow(upstairs.id))?.archivedAt).toEqual(inPast);
  });

  it('keeps an archived type, and answers 404 without a room or floor', async () => {
    const type = await createRoomType(t.db, { archivedAt: inPast });
    const room = await createRoom(t.db, { roomTypeId: type.id, archivedAt: inPast });
    expect((await api.restore(room.id)).json()).toMatchObject({
      data: { roomType: { id: type.id, archived: true } },
    });
    for (const id of [UNKNOWN, 'x']) {
      expect((await api.restore(id)).statusCode).toBe(404);
      expect((await restoreFloor(id)).statusCode).toBe(404);
    }
  });
});

/** `first` runs, stays open, and is seen to block `second`; then it commits. */
async function inTurn<T>(first: (tx: Transaction) => Promise<unknown>, second: () => Promise<T>) {
  const held = await holdOpen(t.db, first);
  const answer = second();
  answer.catch(() => undefined);
  await untilBlockedBy(t.pool, held.tx);
  await held.commit();
  return answer;
}

describe('removing at the same moment as something else', () => {
  it('a booking: whoever has the room first', async () => {
    const booking = async (roomId: string) => ({
      ...{ source: 'ADMIN' as const, adminId: client.admin.id, roomId },
      contact: { name: 'ก', email: 'a@example.test', phone: '0812345678' },
      moveInDate: await day(t.db, 1),
    });
    const first = await createRoom(t.db);
    const wanted = await booking(first.id);
    const res = await inTurn(
      (tx) => book(tx, wanted),
      () => remove(first.id),
    );
    expect(errorOf(res).code).toBe('ROOM_IN_USE');
    await t.db.update(bookings).set({ status: 'CANCELLED' });

    const second = await createRoom(t.db);
    const late = await booking(second.id);
    // Holds the removal in the middle: it has the room and waits for an amenity of it.
    const amenity = await createAmenity(t.db);
    await t.db.insert(roomAmenities).values({ roomId: second.id, amenityId: amenity.id });
    const pausing = await holdOpen(t.db, (tx) =>
      tx.select().from(amenities).where(eq(amenities.id, amenity.id)).for('update'),
    );
    const removing = remove(second.id);
    await untilBlockedBy(t.pool, pausing.tx);
    const outcome = outcomeOf(t.db.transaction((tx) => book(tx, late)));
    await pause(50);
    await pausing.commit();
    expect((await removing).json()).toEqual({ data: { result: 'DELETED' } });
    expect(await outcome).toBe('ROOM_NOT_AVAILABLE');
  });

  it('a check-in: the room is lived in, so it stays', async () => {
    const booking = await createBooking(t.db, { status: 'APPROVED' });
    const res = await inTurn(
      async (tx) => {
        await lockRoom(tx, booking.roomId);
        await tx.update(bookings).set({ status: 'CHECKED_IN' }).where(eq(bookings.id, booking.id));
        await createTenancy(tx, { roomId: booking.roomId, bookingId: booking.id });
      },
      () => remove(booking.roomId),
    );
    expect(errorOf(res).code).toBe('ROOM_IN_USE');
  });

  it('a viewing: the room is archived, not deleted', async () => {
    const room = await createRoom(t.db);
    const visit = await createVisit(t.db);
    const res = await inTurn(
      (tx) => tx.insert(visitRooms).values({ visitId: visit.id, roomId: room.id }),
      () => remove(room.id),
    );
    expect(res.json()).toEqual({ data: { result: 'ARCHIVED' } });
    expect(await t.db.$count(visitRooms)).toBe(1);
  });

  it('a restore of the same room, and the same removal twice', async () => {
    const { booked } = await mixedFloor();
    for (let round = 0; round < 10; round += 1) {
      const answers = await Promise.all([
        remove(booked.id),
        api.restore(booked.id),
        remove(booked.id),
      ]);
      expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200]);
    }
  });

  it('two lists with the same rooms in another order', async () => {
    for (let round = 0; round < 10; round += 1) {
      const ids: string[] = [];
      for (let n = 0; n < 6; n += 1) ids.push((await createRoom(t.db)).id);
      const answers = await Promise.all([api.remove(ids), api.remove([...ids].reverse())]);
      expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 404]);
    }
  });

  it('an amenity of the rooms that is deleted: no deadlock', async () => {
    for (let round = 0; round < 10; round += 1) {
      const amenity = await createAmenity(t.db);
      const ids: string[] = [];
      for (let n = 0; n < 6; n += 1) {
        const { id } = await createRoom(t.db);
        await t.db.insert(roomAmenities).values({ roomId: id, amenityId: amenity.id });
        ids.push(id);
      }
      const answers = await Promise.all([
        api.remove(ids),
        client.send('DELETE', `/api/admin/amenities/${amenity.id}`),
      ]);
      expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    }
  });
});

describe('removing a floor while a room comes to it', () => {
  const body = async (floorId: string, number = '901') => ({
    ...{ floorId, number, roomTypeId: (await createRoomType(t.db)).id },
    ...{ sizeSqm: 24, rentSatang: 100, depositSatang: 0 },
  });
  /** The floor is removed once the transaction that holds `what` ends. */
  const lockFloor = (id: string) => (tx: Transaction) =>
    tx.select().from(floors).where(eq(floors.id, id)).for('update');

  it.each(['create', 'generate', 'move'] as const)(
    '%s first: the room is removed with the floor',
    async (how) => {
      const floor = await createFloor(t.db);
      const elsewhere = await createRoom(t.db);
      const type = await createRoomType(t.db);
      // What the request does, held open just before its commit.
      const res = await inTurn(
        async (tx) => {
          await tx.select().from(floors).where(eq(floors.id, floor.id)).for('key share');
          if (how === 'move') {
            await tx.update(rooms).set({ floorId: floor.id }).where(eq(rooms.id, elsewhere.id));
          } else {
            await createRoom(tx, { floorId: floor.id, roomTypeId: type.id });
          }
        },
        () => api.removeFloors([floor.id]),
      );
      expect(reportOf(res).rooms).toHaveLength(1);
      expect(await floorRow(floor.id)).toBeUndefined();
    },
  );

  it.each(['create', 'generate', 'move'] as const)(
    '%s second: it is told that the floor is gone',
    async (how) => {
      for (const end of ['archived', 'deleted'] as const) {
        const floor = await createFloor(t.db);
        const elsewhere = await createRoom(t.db);
        const { floorId, number, ...shared } = await body(floor.id);
        const act = () =>
          how === 'create'
            ? client.send('POST', '/api/admin/rooms', { floorId, number, ...shared })
            : how === 'generate'
              ? client.send('POST', `/api/admin/floors/${floorId}/rooms/generate`, {
                  ...{ from: 1, to: 2, template: '{n}', ...shared },
                })
              : api.patch(elsewhere.id, { floorId });
        const res = await inTurn(async (tx) => {
          await lockFloor(floorId)(tx);
          await (end === 'deleted'
            ? tx.delete(floors).where(eq(floors.id, floorId))
            : tx
                .update(floors)
                .set({ archivedAt: sql`now()` })
                .where(eq(floors.id, floorId)));
        }, act);
        const code =
          how !== 'generate'
            ? 'VALIDATION'
            : end === 'deleted'
              ? 'NOT_FOUND'
              : 'INVALID_TRANSITION';
        expect(errorOf(res).code, end).toBe(code);
        expect(await t.db.$count(rooms, eq(rooms.floorId, floorId))).toBe(0);
      }
    },
  );

  it('never leaves a live room on an archived or missing floor, whatever comes first', async () => {
    for (let round = 0; round < 15; round += 1) {
      const floor = await createFloor(t.db);
      const old = await createRoom(t.db, { floorId: floor.id });
      await createBooking(t.db, { roomId: old.id, status: 'CANCELLED' });
      await remove(old.id);
      const elsewhere = await createRoom(t.db);
      const actions = [
        client.send('POST', '/api/admin/rooms', await body(floor.id, `N${round}`)),
        api.patch(elsewhere.id, { floorId: floor.id }),
        api.restore(old.id),
      ];
      const answers = await Promise.all([removeFloor(floor.id), ...actions]);
      expect(answers.filter(({ statusCode }) => statusCode >= 500)).toEqual([]);
      const { rows } = await t.db.execute(sql`
        SELECT r.id FROM rooms r JOIN floors f ON f.id = r.floor_id
        WHERE r.archived_at IS NULL AND f.archived_at IS NOT NULL`);
      expect(rows).toEqual([]);
    }
  });

  it('a room that moves away at that moment is left alone', async () => {
    const [from, to] = [await createFloor(t.db), await createFloor(t.db)];
    const room = await createRoom(t.db, { floorId: from.id });
    const res = await inTurn(
      (tx) => tx.update(rooms).set({ floorId: to.id }).where(eq(rooms.id, room.id)),
      () => api.removeFloors([from.id]),
    );
    expect(reportOf(res)).toMatchObject({ floors: [{ result: 'DELETED' }], rooms: [] });
    expect(await roomRow(room.id)).toMatchObject({ archivedAt: null, floorId: to.id });
  });
});
