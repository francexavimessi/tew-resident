import type { AdminRoom } from '@tew-resident/shared/schemas/rooms';
import { MAX_ROOM_PRICE_SATANG } from '@tew-resident/shared/schemas/rooms';
import type { AdminFloorItem } from '@tew-resident/shared/schemas/floors';
import type { PublicRoomDetail } from '@tew-resident/shared/schemas/public';
import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  amenities,
  bookings,
  floors,
  roomTagAssignments,
  roomTags,
  roomTypes,
  rooms,
  tenancies,
} from '../src/db/schema';
import { errorOf, invalid, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { holdOpen, pause, releaseHeld, untilBlockedBy } from './domain';
import {
  createAmenity,
  createBooking,
  createFloor,
  createPhoto,
  createRoom,
  createRoomTag,
  createRoomType,
  createTenancy,
  createUser,
} from './factories';
import { queriesOf } from './query-log';
import { newRoomBody, roomClient, UNKNOWN } from './room-client';

const t = useTestDb();
const client = useAdminApi(t);
const api = roomClient(client);
afterEach(releaseHeld);

const ROOMS = '/api/admin/rooms';
const FLOORS = '/api/admin/floors';
const DUPLICATE = { status: 409, code: 'DUPLICATE_ROOM_NUMBER', fields: ['number'] };
const messageOf = (res: { json<T>(): T }) =>
  res.json<{ error: { message: string } }>().error.message;

describe('/api/admin/floors (AC-17)', () => {
  it('creates and changes a floor, with a label of its own or the usual one', async () => {
    const res = await client.send('POST', FLOORS, { number: 6 });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const floor = res.json<{ data: AdminFloorItem }>().data;
    expect(floor).toEqual({ id: expect.any(String), number: 6, label: 'ชั้น 6' });
    expect(await client.ok('PATCH', `${FLOORS}/${floor.id}`, { label: 'ชั้น G' })).toEqual({
      ...floor,
      label: 'ชั้น G',
    });
    expect((await client.audit()).map(({ action, data }) => [action, data])).toEqual([
      ['FLOOR_CREATED', null],
      ['FLOOR_UPDATED', { fields: ['label'] }],
    ]);
  });

  it('refuses a number that another floor has, but not that of an archived one', async () => {
    await createFloor(t.db, { number: 5, archivedAt: new Date() });
    await client.ok('POST', FLOORS, { number: 5 });
    const { id } = await client.ok<AdminFloorItem>('POST', FLOORS, { number: 6 });
    const duplicate = { status: 409, code: 'DUPLICATE_FLOOR_NUMBER', fields: ['number'] };
    expect(errorOf(await client.send('POST', FLOORS, { number: 5 }))).toEqual(duplicate);
    expect(errorOf(await client.send('PATCH', `${FLOORS}/${id}`, { number: 5 }))).toEqual(
      duplicate,
    );
  });

  it.each<[object, string]>([
    [{}, 'number'],
    [{ number: 1.5 }, 'number'],
    [{ number: 40_000 }, 'number'],
    [{ number: 1, label: ' ' }, 'label'],
    [{ number: 1, archived: false }, 'root'],
  ])('refuses %j', async (body, field) => {
    expect(errorOf(await client.send('POST', FLOORS, body))).toEqual(invalid(field));
  });

  it('answers 404 without a floor, and 409 for an archived one', async () => {
    const { id } = await createFloor(t.db, { archivedAt: new Date() });
    for (const missing of [UNKNOWN, 'x']) {
      const res = await client.send('PATCH', `${FLOORS}/${missing}`, { label: 'ก' });
      expect(res.statusCode).toBe(404);
    }
    const res = await client.send('PATCH', `${FLOORS}/${id}`, { label: 'ก' });
    expect(errorOf(res)).toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
  });
});

describe('/api/admin/rooms (AC-17, AC-18)', () => {
  it('creates a room, shows it on the site at once and records it', async () => {
    const { floor, type, body } = await newRoomBody(t);
    const tag = await createRoomTag(t.db, { labelTh: 'ห้องมุม' });
    const amenity = await createAmenity(t.db);
    const res = await client.send('POST', ROOMS, {
      ...body,
      tourUrl: 'https://tour.example.com/301',
      note: 'ภายใน',
      tagIds: [tag.id, tag.id],
      amenityIds: [amenity.id],
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const room = res.json<{ data: AdminRoom }>().data;
    expect(room).toEqual({
      id: expect.any(String),
      number: '301',
      floor: { id: floor.id, number: 3, label: 'ชั้น 3' },
      roomType: { id: type.id, name: 'แอร์', archived: false },
      sizeSqm: 24.5,
      rentSatang: 450_000,
      depositSatang: 900_000,
      tourUrl: 'https://tour.example.com/301',
      note: 'ภายใน',
      status: 'AVAILABLE',
      archivedAt: null,
      tagIds: [tag.id],
      amenityIds: [amenity.id],
      photos: [],
    });
    expect(await api.read(room.id)).toEqual(room);
    expect((await api.site()).floors[0]).toMatchObject({
      availableCount: 1,
      rooms: [{ number: '301', rentSatang: 450_000, tags: ['ห้องมุม'] }],
    });
    expect(await client.audit()).toEqual([
      { action: 'ROOM_CREATED', entity: 'room', entityId: room.id, data: null },
    ]);
  });

  it('refuses a number in use, whatever its letter case, and takes that of an archived room', async () => {
    const { floor, body } = await newRoomBody(t, { number: 'A101' });
    await createRoom(t.db, { floorId: floor.id, number: 'A101', archivedAt: new Date() });
    await api.create(body);
    const res = await client.send('POST', ROOMS, { ...body, number: 'a101' });
    expect(errorOf(res)).toEqual(DUPLICATE);
    expect(messageOf(res)).toBe('เลขห้องนี้มีอยู่แล้ว');
    const other = await api.create({ ...body, number: 'A102' });
    expect(errorOf(await api.patch(other.id, { number: 'a101' }))).toEqual(DUPLICATE);
    // Its own number in another letter case is no clash.
    expect((await api.patch(other.id, { number: 'a102' })).statusCode).toBe(200);
  });

  it.each<[object, string]>([
    [{ number: '30 1' }, 'number'],
    [{ number: '<b>1</b>' }, 'number'],
    [{ number: '12345678901' }, 'number'],
    [{ rentSatang: 0 }, 'rentSatang'],
    [{ rentSatang: 450_050 }, 'rentSatang'],
    [{ rentSatang: MAX_ROOM_PRICE_SATANG + 100 }, 'rentSatang'],
    [{ depositSatang: -100 }, 'depositSatang'],
    [{ sizeSqm: 0 }, 'sizeSqm'],
    [{ sizeSqm: 24.55 }, 'sizeSqm'],
    [{ tourUrl: 'http://tour.example.com' }, 'tourUrl'],
    [{ floorId: 'x' }, 'floorId'],
    [{ floorId: UNKNOWN }, 'floorId'],
    [{ roomTypeId: UNKNOWN }, 'roomTypeId'],
    [{ tagIds: [UNKNOWN] }, 'tagIds'],
    [{ amenityIds: [UNKNOWN] }, 'amenityIds'],
    [{ status: 'OCCUPIED' }, 'root'],
  ])('refuses %j, for a new room and for a change', async (change, field) => {
    const { body } = await newRoomBody(t);
    expect(errorOf(await client.send('POST', ROOMS, { ...body, ...change }))).toEqual(
      invalid(field),
    );
    expect(await t.db.$count(rooms)).toBe(0);
    const { id } = await api.create(body);
    expect(errorOf(await api.patch(id, change))).toEqual(invalid(field));
  });

  it('takes the highest price there may be, and the site can still show it', async () => {
    const { body } = await newRoomBody(t);
    const price = MAX_ROOM_PRICE_SATANG;
    await api.create({ ...body, rentSatang: price, depositSatang: price });
    const detail = await client.ok<PublicRoomDetail>('GET', '/api/public/rooms/301');
    expect(detail.moveInCost.totalSatang).toBe(2 * price);
  });

  it('changes only what is sent', async () => {
    const { body } = await newRoomBody(t);
    const [kept, dropped, added] = [
      await createRoomTag(t.db, { sortOrder: 1 }),
      await createRoomTag(t.db, { sortOrder: 2 }),
      await createRoomTag(t.db, { sortOrder: 3 }),
    ];
    const room = await api.create({ ...body, note: 'เดิม', tagIds: [kept.id, dropped.id] });
    const res = await api.patch(room.id, { sizeSqm: 30, tagIds: [added.id, kept.id] });
    expect(res.json<{ data: AdminRoom }>().data).toEqual({
      ...room,
      sizeSqm: 30,
      tagIds: [kept.id, added.id],
    });
    expect((await client.audit()).at(-1)).toMatchObject({
      action: 'ROOM_UPDATED',
      data: { fields: ['sizeSqm', 'tagIds'] },
    });
    expect((await api.patch(room.id, { note: '' })).json()).toMatchObject({ data: { note: null } });
    expect(errorOf(await api.patch(room.id, {})).code).toBe('VALIDATION');
  });

  it('places a room by its number among the others of the floor', async () => {
    const { floor, type, body } = await newRoomBody(t);
    for (const [index, number] of ['302', '304', '310'].entries()) {
      await createRoom(t.db, {
        ...{ floorId: floor.id, roomTypeId: type.id, number, sortOrder: index },
      });
    }
    for (const number of ['311', '303', '301', '1001']) await api.create({ ...body, number });
    const numbers = async () => (await api.site()).floors.map((f) => f.rooms.map((r) => r.number));
    expect(await numbers()).toEqual([['301', '302', '303', '304', '310', '311', '1001']]);

    const upstairs = await createFloor(t.db, { number: 4 });
    const moved = await createRoom(t.db, { floorId: upstairs.id, number: '305', sortOrder: 9 });
    await api.patch(moved.id, { floorId: floor.id });
    expect(await numbers()).toEqual([
      [],
      ['301', '302', '303', '304', '305', '310', '311', '1001'],
    ]);
  });

  it('leaves the price of bookings and tenancies as it was agreed', async () => {
    const booking = await createBooking(t.db);
    const tenancy = await createTenancy(t.db);
    for (const id of [booking.roomId, tenancy.roomId]) {
      const res = await api.patch(id, { rentSatang: 999_900, depositSatang: 100 });
      expect(res.statusCode).toBe(200);
    }
    expect(await t.db.select().from(bookings)).toEqual([booking]);
    expect(await t.db.select().from(tenancies)).toEqual([tenancy]);
  });

  it('answers 404 without a room, and 409 for a change of an archived one', async () => {
    for (const id of [UNKNOWN, 'x']) {
      expect((await client.send('GET', `${ROOMS}/${id}`)).statusCode).toBe(404);
      expect((await api.patch(id, { sizeSqm: 30 })).statusCode).toBe(404);
    }
    const { id } = await createRoom(t.db, { archivedAt: new Date() });
    expect(await api.read(id)).toMatchObject({ status: null, archivedAt: expect.any(String) });
    expect(errorOf(await api.patch(id, { sizeSqm: 30 }))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
  });
});

describe('types and tags that are archived', () => {
  it('cannot be chosen, but a room that has them can be edited and keeps them', async () => {
    const { body } = await newRoomBody(t);
    const type = await createRoomType(t.db, { archivedAt: new Date() });
    const [tag, other] = [
      await createRoomTag(t.db, { archivedAt: new Date() }),
      await createRoomTag(t.db, { archivedAt: new Date() }),
    ];
    const live = await api.create(body);
    for (const [change, field] of [
      [{ roomTypeId: type.id }, 'roomTypeId'],
      [{ tagIds: [tag.id] }, 'tagIds'],
    ] as const) {
      expect(errorOf(await api.patch(live.id, change))).toEqual(invalid(field));
    }

    const old = await createRoom(t.db, { roomTypeId: type.id });
    await t.db.insert(roomTagAssignments).values({ roomId: old.id, tagId: tag.id });
    const same = { roomTypeId: type.id, tagIds: [tag.id], sizeSqm: 31 };
    expect((await api.patch(old.id, same)).json()).toMatchObject({
      data: { sizeSqm: 31, tagIds: [tag.id], roomType: { archived: true } },
    });
    const more = await api.patch(old.id, { tagIds: [tag.id, other.id] });
    expect(errorOf(more)).toEqual(invalid('tagIds'));
  });

  it.each(['roomTypeId', 'tagIds'] as const)(
    'refuses one that is being archived at this moment (%s)',
    async (field) => {
      const { body, type } = await newRoomBody(t);
      const tag = await createRoomTag(t.db);
      const table = field === 'tagIds' ? roomTags : roomTypes;
      const id = field === 'tagIds' ? tag.id : type.id;
      const archiving = await holdOpen(t.db, async (tx) => {
        await tx.select().from(table).where(eq(table.id, id)).for('update');
        await tx
          .update(table)
          .set({ archivedAt: sql`now()` })
          .where(eq(table.id, id));
      });
      const creating = client.send('POST', ROOMS, { ...body, tagIds: [tag.id] });
      await untilBlockedBy(t.pool, archiving.tx);
      await archiving.commit();
      expect(errorOf(await creating)).toEqual(invalid(field));
      expect(await t.db.$count(rooms)).toBe(0);
    },
  );

  it.each(['room-types', 'room-tags'] as const)(
    'are archived, not deleted, when a room gets one first (%s)',
    async (list) => {
      const { body, type } = await newRoomBody(t);
      const tag = await createRoomTag(t.db);
      // The new room has chosen both and waits for the number.
      const number = await holdOpen(t.db, (tx) =>
        tx.insert(rooms).values({
          ...{ floorId: body.floorId, roomTypeId: type.id, number: '301', sizeSqm: 1 },
          ...{ monthlyRentSatang: 100, depositSatang: 0 },
        }),
      );
      const other = await createRoomType(t.db);
      const creating = client.send('POST', ROOMS, {
        ...body,
        roomTypeId: other.id,
        tagIds: [tag.id],
      });
      await untilBlockedBy(t.pool, number.tx);
      const id = list === 'room-tags' ? tag.id : other.id;
      const removing = client.ok('DELETE', `/api/admin/${list}/${id}`);
      await pause(100);
      await number.rollback();
      expect((await creating).statusCode).toBe(201);
      expect(await removing).toEqual({ result: 'ARCHIVED' });
    },
  );
});

describe('races for a room', () => {
  it('gives one number to one of two new rooms', async () => {
    const { body } = await newRoomBody(t);
    for (let round = 0; round < 10; round += 1) {
      const answers = await Promise.all(
        [`B${round}`, `b${round}`].map((number) => client.send('POST', ROOMS, { ...body, number })),
      );
      expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
    }
  });

  it('waits for an amenity that is being deleted, instead of a deadlock', async () => {
    const { body } = await newRoomBody(t);
    const [old, next] = [await createAmenity(t.db), await createAmenity(t.db)];
    const room = await api.create({ ...body, amenityIds: [old.id] });
    const deleting = await holdOpen(t.db, (tx) =>
      tx.select().from(amenities).where(eq(amenities.id, old.id)).for('update'),
    );
    const change = api.patch(room.id, { amenityIds: [next.id] });
    await untilBlockedBy(t.pool, deleting.tx);
    await deleting.tx.delete(amenities).where(eq(amenities.id, old.id));
    await deleting.commit();
    expect((await change).json()).toMatchObject({ data: { amenityIds: [next.id] } });
  });
});

describe('PUT /api/admin/rooms/:id/maintenance (AC-17)', () => {
  const set = (id: string, on: unknown) => client.send('PUT', `${ROOMS}/${id}/maintenance`, { on });

  it('switches AVAILABLE and MAINTENANCE, seen by the site at once', async () => {
    const { id } = await createRoom(t.db);
    expect((await set(id, true)).json()).toMatchObject({ data: { status: 'MAINTENANCE' } });
    expect((await api.site()).floors[0]?.rooms[0]?.status).toBe('MAINTENANCE');
    expect((await set(id, false)).json()).toMatchObject({ data: { status: 'AVAILABLE' } });
  });

  it('refuses a room that is booked or lived in', async () => {
    const { roomId: reserved } = await createBooking(t.db);
    const { roomId: occupied } = await createTenancy(t.db);
    for (const id of [reserved, occupied]) {
      expect(errorOf(await set(id, true))).toMatchObject({
        status: 409,
        code: 'INVALID_TRANSITION',
      });
    }
    expect(errorOf(await set(reserved, 'yes'))).toEqual(invalid('on'));
    expect((await set(UNKNOWN, true)).statusCode).toBe(404);
  });
});

describe('GET /api/admin/floor-plan', () => {
  it('is the plan of the site with ids, tenants and bookings that still hold', async () => {
    const floor = await createFloor(t.db, { number: 2, label: 'ชั้น 2' });
    const empty = await createFloor(t.db, { number: 3, label: 'ชั้น 3' });
    const on = (number: string) => createRoom(t.db, { floorId: floor.id, number });
    const [free, pending, approved, ended, lived] = [
      await on('201'),
      await on('202'),
      await on('203'),
      await on('204'),
      await on('205'),
    ];
    const waiting = await createBooking(t.db, { roomId: pending.id });
    const agreed = await createBooking(t.db, { roomId: approved.id, status: 'APPROVED' });
    await createBooking(t.db, { roomId: ended.id, holdExpiresAt: sql`now() - interval '1 hour'` });
    const user = await createUser(t.db, { fullName: 'สมชาย ใจดี' });
    const tenancy = await createTenancy(t.db, { roomId: lived.id, userId: user.id });
    await createTenancy(t.db, { roomId: free.id, status: 'ENDED', endDate: '2027-02-01' });

    const res = await client.send('GET', '/api/admin/floor-plan');
    expect(res.headers['cache-control']).toBe('no-store');
    const plan = await api.floorPlan();
    const nothing = {
      ...{ tenantName: null, activeTenancyId: null },
      ...{ activeBookingId: null, activeBookingStatus: null, unpaidBillCount: 0 },
    };
    const extras = [
      { id: free.id, ...nothing },
      { id: pending.id, ...nothing, activeBookingId: waiting.id, activeBookingStatus: 'PENDING' },
      { id: approved.id, ...nothing, activeBookingId: agreed.id, activeBookingStatus: 'APPROVED' },
      { id: ended.id, ...nothing },
      { id: lived.id, ...nothing, tenantName: 'สมชาย ใจดี', activeTenancyId: tenancy.id },
    ];
    const site = await api.site();
    expect(plan).toEqual({
      ...site,
      floors: site.floors.map((shown, index) => ({
        ...shown,
        id: [empty.id, floor.id][index],
        rooms: shown.rooms.map((card, place) => ({ ...card, ...extras[place] })),
      })),
    });
    expect(plan.floors[1]?.rooms.map(({ status }) => status)).toEqual([
      ...['AVAILABLE', 'RESERVED', 'RESERVED', 'AVAILABLE', 'OCCUPIED'],
    ]);
    expect(JSON.stringify(site)).not.toContain('สมชาย');
    expect(client.api.logs()).not.toContain('สมชาย');
  });

  it('takes as many queries for 30 rooms as for one', async () => {
    const { roomId } = await createTenancy(t.db);
    await createPhoto(t.db, { roomId });
    const one = await queriesOf(() => api.floorPlan());
    const [floor] = await t.db.select().from(floors);
    for (let n = 0; n < 29; n += 1) {
      const room = await createRoom(t.db, floor ? { floorId: floor.id } : {});
      await (n % 2 ? createTenancy : createBooking)(t.db, { roomId: room.id });
    }
    const many = await queriesOf(() => api.floorPlan());
    expect(many.result.summary.totalCount).toBe(30);
    expect(many.queries).toHaveLength(one.queries.length);
  });
});
