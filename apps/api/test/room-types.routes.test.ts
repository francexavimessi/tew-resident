import type { PublicRoomDetail, PublicRoomType } from '@tew-resident/shared/schemas/public';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { amenities, files, moveInFees, photos, roomTypes, rooms } from '../src/db/schema';
import { createFilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { errorOf, invalid, stateOf, useAdminApi } from './admin-client';
import { catchPgError, useTestDb } from './db';
import { createAmenity, createFloor, createRoom, createRoomType } from './factories';
import { png } from './fixtures/files';

const t = useTestDb();
const client = useAdminApi(t);

const URL = '/api/admin/room-types';
const NEW = { code: 'air-24', name: 'ห้องแอร์' };
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const list = () => client.ok<RoomType[]>('GET', URL);
const create = (body: object = NEW) => client.ok<RoomType>('POST', URL, body);
const publicCodes = async () =>
  (await client.ok<PublicRoomType[]>('GET', '/api/public/room-types')).map(({ code }) => code);

describe('/api/admin/room-types (AC-30)', () => {
  it('creates at the end of the list, shows in the filter of the site and writes audit rows', async () => {
    const wifi = await createAmenity(t.db, { sortOrder: 1 });
    const bed = await createAmenity(t.db, { sortOrder: 2 });
    await create({ code: 'zebra', name: 'ห้องแรก' });
    const res = await client.send('POST', URL, {
      ...NEW,
      description: 'เตียงคู่\nพร้อมโต๊ะ',
      tourUrl: 'https://tour.example.com/air 24',
      amenityIds: [wifi.id, bed.id, wifi.id],
    });
    expect(res.statusCode).toBe(201);
    const created = res.json<{ data: RoomType }>().data;
    expect(created).toEqual({
      id: expect.any(String),
      ...NEW,
      description: 'เตียงคู่\nพร้อมโต๊ะ',
      tourUrl: 'https://tour.example.com/air%2024',
      amenityIds: [wifi.id, bed.id],
      floorPlan: null,
      photos: [],
      archived: false,
      roomCount: 0,
    });
    expect((await list()).map(({ code }) => code)).toEqual(['zebra', 'air-24']);
    expect(await publicCodes()).toEqual(['zebra', 'air-24']);
    expect(await client.audit()).toContainEqual({
      action: 'ROOM_TYPE_CREATED',
      entity: 'room_type',
      entityId: created.id,
      data: null,
    });
  });

  it('changes only what is sent', async () => {
    const wifi = await createAmenity(t.db, { sortOrder: 1 });
    const bed = await createAmenity(t.db, { sortOrder: 2 });
    const { id } = await create({ ...NEW, amenityIds: [wifi.id], description: 'เดิม' });
    const renamed = await client.ok<RoomType>('PATCH', `${URL}/${id}`, { name: 'ห้องใหม่' });
    expect(renamed).toMatchObject({ name: 'ห้องใหม่', description: 'เดิม', amenityIds: [wifi.id] });
    const changed = await client.ok<RoomType>('PATCH', `${URL}/${id}`, {
      amenityIds: [bed.id],
      description: '',
    });
    expect(changed).toMatchObject({ amenityIds: [bed.id], description: null });
    expect(await client.audit()).toContainEqual({
      action: 'ROOM_TYPE_UPDATED',
      entity: 'room_type',
      entityId: id,
      data: { fields: ['amenityIds', 'description'] },
    });
  });

  it('refuses a code that another type has, archived ones too, with 409', async () => {
    await createRoomType(t.db, { code: 'air-24', archivedAt: new Date() });
    const other = await create({ code: 'fan', name: 'ห้องพัดลม' });
    const duplicate = { status: 409, code: 'DUPLICATE_CODE', fields: ['code'] };
    expect(errorOf(await client.send('POST', URL, NEW))).toEqual(duplicate);
    const renamed = await client.send('PATCH', `${URL}/${other.id}`, { code: 'air-24' });
    expect(errorOf(renamed)).toEqual(duplicate);
    expect(await list()).toHaveLength(2);
  });

  it.each<[object, string]>([
    [{ ...NEW, code: 'Air 24' }, 'code'],
    [{ code: 'air' }, 'name'],
    [{ ...NEW, tourUrl: 'http://tour.example.com' }, 'tourUrl'],
    [{ ...NEW, tourUrl: 'javascript:alert(1)' }, 'tourUrl'],
    [{ ...NEW, amenityIds: ['x'] }, 'amenityIds.0'],
    [{ ...NEW, amenityIds: [UNKNOWN] }, 'amenityIds'],
    [{ ...NEW, sortOrder: 3 }, 'root'],
  ])('refuses %j', async (body, field) => {
    expect(errorOf(await client.send('POST', URL, body))).toEqual(invalid(field));
    expect(await list()).toEqual([]);
  });

  it('archives a type that rooms use: gone from the filter, still on its rooms, and restorable', async () => {
    const type = await create();
    const room = await createRoom(t.db, { roomTypeId: type.id, number: '301' });
    expect(await client.ok('DELETE', `${URL}/${type.id}`)).toEqual({ result: 'ARCHIVED' });
    // Again is fine, and is not another change.
    expect(await client.ok('DELETE', `${URL}/${type.id}`)).toEqual({ result: 'ARCHIVED' });

    expect(await publicCodes()).toEqual([]);
    expect(await list()).toMatchObject([{ archived: true, roomCount: 1 }]);
    const detail = await client.ok<PublicRoomDetail>('GET', `/api/public/rooms/${room.number}`);
    expect(detail.typeName).toBe('ห้องแอร์');
    const archived = (await client.audit()).filter(({ action }) => action === 'ROOM_TYPE_ARCHIVED');
    expect(archived).toHaveLength(1);

    await client.ok('PATCH', `${URL}/${type.id}`, { archived: false });
    expect(await publicCodes()).toEqual(['air-24']);
    const archive = await client.send('PATCH', `${URL}/${type.id}`, { archived: true });
    expect(errorOf(archive)).toEqual(invalid('archived'));
  });

  it('really deletes an unused type, with its photos, floor plan, fees and their files', async () => {
    const service = createFilesService({
      db: t.db,
      storage: createLocalStorageDriver(client.uploads),
    });
    const upload = async () =>
      service.upload({ kind: 'ROOM_PHOTO', data: await png({ width: 40, height: 30 }) });
    const type = await create();
    const [plan, photo, unrelated] = [await upload(), await upload(), await upload()];
    await t.db.update(roomTypes).set({ floorPlanFileId: plan.id }).where(eq(roomTypes.id, type.id));
    await t.db.insert(photos).values({ roomTypeId: type.id, fileId: photo.id });
    await t.db.insert(moveInFees).values({ labelTh: 'x', amountSatang: 0, roomTypeId: type.id });

    expect(await client.ok('DELETE', `${URL}/${type.id}`)).toEqual({ result: 'DELETED' });
    expect(await list()).toEqual([]);
    expect(await t.db.select().from(moveInFees)).toEqual([]);
    expect((await t.db.select().from(files)).map(({ id }) => id)).toEqual([unrelated.id]);
    expect(await client.stored()).toEqual([unrelated.storageKey]);
  });

  it('waits for a room that is getting the type at this moment, and then archives', async () => {
    const type = await create();
    const floor = await createFloor(t.db);
    let deletion: Promise<unknown> | undefined;
    await t.db.transaction(async (tx) => {
      await tx.insert(rooms).values({
        ...{ floorId: floor.id, roomTypeId: type.id, number: '301', sizeSqm: 24 },
        ...{ monthlyRentSatang: 450_000, depositSatang: 0 },
      });
      deletion = client.ok('DELETE', `${URL}/${type.id}`);
      expect(await stateOf(deletion)).toBe('waiting');
    });
    expect(await deletion).toEqual({ result: 'ARCHIVED' });
  });

  it('never leaves a room without its type when both happen at once', async () => {
    const floor = await createFloor(t.db);
    for (let round = 0; round < 10; round += 1) {
      const type = await create({ code: `type-${round}`, name: 'ห้อง' });
      const [removal, assignment] = await Promise.allSettled([
        client.ok<{ result: string }>('DELETE', `${URL}/${type.id}`),
        createRoom(t.db, { roomTypeId: type.id, floorId: floor.id }),
      ]);
      if (removal.status === 'rejected') throw removal.reason;
      expect(removal.value.result).toBe(assignment.status === 'fulfilled' ? 'ARCHIVED' : 'DELETED');
      if (assignment.status === 'rejected') {
        const error = await catchPgError(Promise.reject(assignment.reason as Error));
        expect(error.code).toBe('23503');
      }
    }
  });

  it('waits for an amenity that is being deleted, instead of a deadlock', async () => {
    const [old, next] = [await createAmenity(t.db), await createAmenity(t.db)];
    const type = await create({ ...NEW, amenityIds: [old.id] });
    const change = await t.db.transaction(async (tx) => {
      await tx.select().from(amenities).where(eq(amenities.id, old.id)).for('update');
      const request = client.send('PATCH', `${URL}/${type.id}`, { amenityIds: [old.id, next.id] });
      expect(await stateOf(request)).toBe('waiting');
      await tx.delete(amenities).where(eq(amenities.id, old.id));
      return { request };
    });
    expect(errorOf(await change.request)).toEqual(invalid('amenityIds'));
    expect(await list()).toMatchObject([{ amenityIds: [] }]);
  });

  it('puts the list in a new order, all or nothing', async () => {
    const [a, b, c] = [
      await create({ code: 'a', name: 'ก' }),
      await create({ code: 'b', name: 'ข' }),
      await create({ code: 'c', name: 'ค' }),
    ];
    const ordered = await client.ok<RoomType[]>('PUT', `${URL}/order`, { ids: [c.id, a.id, b.id] });
    expect(ordered.map(({ code }) => code)).toEqual(['c', 'a', 'b']);
    expect(await publicCodes()).toEqual(['c', 'a', 'b']);
    for (const ids of [[a.id, b.id], [a.id, b.id, UNKNOWN], []]) {
      const res = await client.send('PUT', `${URL}/order`, { ids });
      expect(errorOf(res)).toMatchObject({ status: 409, code: 'LIST_CHANGED' });
    }
    expect((await list()).map(({ code }) => code)).toEqual(['c', 'a', 'b']);
  });

  it('answers 404 for an id that is not there', async () => {
    for (const id of [UNKNOWN, 'not-an-id']) {
      expect(errorOf(await client.send('PATCH', `${URL}/${id}`, { name: 'ก' })).status).toBe(404);
      expect(errorOf(await client.send('DELETE', `${URL}/${id}`)).status).toBe(404);
    }
  });
});
