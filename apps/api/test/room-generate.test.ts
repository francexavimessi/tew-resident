import type { GeneratedRooms } from '@tew-resident/shared/schemas/rooms';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { floors, roomAmenities, roomTagAssignments, rooms } from '../src/db/schema';
import { errorOf, invalid, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { holdOpen, releaseHeld, untilBlockedBy } from './domain';
import {
  createAmenity,
  createFloor,
  createRoom,
  createRoomTag,
  createRoomType,
  type Floor,
  type RoomType,
} from './factories';
import { roomClient, UNKNOWN } from './room-client';

const t = useTestDb();
const client = useAdminApi(t);
const api = roomClient(client);
afterEach(releaseHeld);

const generate = (floorId: string, body: object) =>
  client.send('POST', `/api/admin/floors/${floorId}/rooms/generate`, body);
const generated = (res: { json<T>(): T }) => res.json<{ data: GeneratedRooms }>().data;
const range = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => String(first + index));

async function setUp(number = 6): Promise<{ floor: Floor; type: RoomType; body: object }> {
  const floor = await createFloor(t.db, { number, label: `ชั้น ${number}` });
  const type = await createRoomType(t.db);
  const body = { from: 1, to: 12, roomTypeId: type.id, sizeSqm: 24 };
  return { floor, type, body: { ...body, rentSatang: 450_000, depositSatang: 900_000 } };
}

describe('POST /api/admin/floors/:id/rooms/generate (AC-30)', () => {
  it('makes 601 to 612 on floor 6, with the tags and amenities of all', async () => {
    const { floor, body } = await setUp();
    const [tag, amenity] = [await createRoomTag(t.db), await createAmenity(t.db)];
    const res = await generate(floor.id, { ...body, tagIds: [tag.id], amenityIds: [amenity.id] });
    expect(res.statusCode).toBe(201);
    const numbers = range(601, 12);
    expect(generated(res)).toEqual({ dryRun: false, numbers, taken: [], archived: [] });
    const [shown] = (await api.site()).floors;
    expect(shown).toMatchObject({ label: 'ชั้น 6', availableCount: 12, totalCount: 12 });
    expect(shown?.rooms.map(({ number }) => number)).toEqual(numbers);
    expect(await t.db.$count(roomTagAssignments)).toBe(12);
    expect(await t.db.$count(roomAmenities)).toBe(12);
    expect(await client.audit()).toMatchObject([
      { action: 'ROOMS_GENERATED', entity: 'floor', entityId: floor.id },
    ]);
  });

  it('numbers floor 10, and with a prefix', async () => {
    const { floor, body } = await setUp(10);
    expect(generated(await generate(floor.id, { ...body, to: 2 })).numbers).toEqual([
      ...['1001', '1002'],
    ]);
    const lettered = await generate(floor.id, { ...body, template: '{n}', prefix: 'A', to: 2 });
    expect(generated(lettered).numbers).toEqual(['A1', 'A2']);
  });

  it('creates none when one number is taken, and says which, before and after', async () => {
    const { floor, body } = await setUp();
    const lettered = { ...body, prefix: 'a' };
    await createRoom(t.db, { number: 'A605' });
    await createRoom(t.db, { number: 'A606', archivedAt: new Date() });
    const preview = await generate(floor.id, { ...lettered, dryRun: true });
    expect(preview.statusCode).toBe(200);
    expect(generated(preview)).toEqual({
      dryRun: true,
      numbers: range(601, 12).map((number) => `a${number}`),
      taken: ['A605'],
      archived: ['A606'],
    });
    const res = await generate(floor.id, lettered);
    expect(errorOf(res)).toEqual({ status: 409, code: 'DUPLICATE_ROOM_NUMBER', fields: ['A605'] });
    expect(res.json<{ error: { message: string } }>().error.message).toContain('A605');
    expect(await t.db.$count(rooms)).toBe(2);
    expect(await client.audit()).toEqual([]);

    expect((await generate(floor.id, { ...lettered, from: 6 })).statusCode).toBe(201);
  });

  it('creates nothing with dryRun', async () => {
    const { floor, body } = await setUp();
    expect(generated(await generate(floor.id, { ...body, dryRun: true }))).toEqual({
      ...{ dryRun: true, numbers: range(601, 12), taken: [], archived: [] },
    });
    expect(await t.db.$count(rooms)).toBe(0);
    expect(await client.audit()).toEqual([]);
  });

  it.each<[object, string]>([
    [{ from: 5, to: 4 }, 'from'],
    [{ from: 1.5 }, 'from'],
    [{ from: '1' }, 'from'],
    [{ template: '{nnn}', to: 201 }, 'to'],
    [{ template: '{nnn}', to: 1_000 }, 'to'],
    [{ to: 100 }, 'to'],
    [{ template: '{floor}' }, 'template'],
    [{ prefix: 'ก' }, 'prefix'],
    [{ prefix: 'ABCDEFGHI' }, 'prefix'],
    [{ rentSatang: 0 }, 'rentSatang'],
    [{ roomTypeId: UNKNOWN }, 'roomTypeId'],
    [{ tagIds: [UNKNOWN] }, 'tagIds'],
    [{ amenityIds: [UNKNOWN] }, 'amenityIds'],
    [{ count: 3 }, 'root'],
  ])('refuses %j, the same with dryRun', async (change, field) => {
    const { floor, body } = await setUp();
    for (const dryRun of [true, false]) {
      const res = await generate(floor.id, { ...body, ...change, dryRun });
      expect(errorOf(res)).toEqual(invalid(field));
    }
    expect(await t.db.$count(rooms)).toBe(0);
  });

  it('makes at most 200 at a time', async () => {
    const { floor, body } = await setUp();
    const res = await generate(floor.id, { ...body, template: '{floor}{nnn}', to: 200 });
    expect(res.statusCode).toBe(201);
    expect(await t.db.$count(rooms)).toBe(200);
  });

  it('refuses a floor below 0 in the number, and a floor that is gone or archived', async () => {
    const { floor, body } = await setUp(-1);
    expect(errorOf(await generate(floor.id, body))).toEqual(invalid('floor'));
    expect((await generate(UNKNOWN, body)).statusCode).toBe(404);
    await t.db.update(floors).set({ archivedAt: new Date() }).where(eq(floors.id, floor.id));
    expect(errorOf(await generate(floor.id, body)).code).toBe('INVALID_TRANSITION');
  });

  it('tells which number was taken at the last moment', async () => {
    const { floor, type, body } = await setUp();
    const other = await holdOpen(t.db, (tx) =>
      createRoom(tx, { floorId: floor.id, roomTypeId: type.id, number: '605' }),
    );
    const res = generate(floor.id, body);
    await untilBlockedBy(t.pool, other.tx);
    await other.commit();
    expect(errorOf(await res)).toEqual({
      ...{ status: 409, code: 'DUPLICATE_ROOM_NUMBER', fields: ['605'] },
    });
    expect(await t.db.$count(rooms)).toBe(1);
  });

  it('never ends in a deadlock when two overlap', async () => {
    const { floor, body } = await setUp();
    for (let round = 0; round < 10; round += 1) {
      const template = `{n}${round}`;
      const answers = await Promise.all([
        generate(floor.id, { ...body, template, from: 8, to: 40 }),
        generate(floor.id, { ...body, template, from: 1, to: 30 }),
      ]);
      expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
      await t.db.delete(rooms);
    }
  });
});
