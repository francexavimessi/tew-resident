import type {
  Amenity,
  MoveInFeeItem,
  NearbyPlace,
  RoomTag,
} from '@tew-resident/shared/schemas/catalog';
import type { PublicRoomDetail, PublicSite } from '@tew-resident/shared/schemas/public';
import { describe, expect, it } from 'vitest';

import { roomAmenities, roomTagAssignments, roomTags } from '../src/db/schema';
import { lockList } from '../src/modules/catalog/admin-list';
import { errorOf, invalid, stateOf, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { createAmenity, createRoom, createRoomTag, createRoomType } from './factories';

const t = useTestDb();
const client = useAdminApi(t);

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const TAGS = '/api/admin/room-tags';
const AMENITIES = '/api/admin/amenities';
const FEES = '/api/admin/move-in-fees';
const PLACES = '/api/admin/nearby-places';
const room = (number: string) => client.ok<PublicRoomDetail>('GET', `/api/public/rooms/${number}`);

/** What the four lists have in common. */
describe.each([
  {
    url: TAGS,
    name: 'ROOM_TAG',
    entity: 'room_tag',
    items: [{ label: 'ห้องมุม' }, { label: 'วิวดี' }, { label: 'ก่อนใคร' }],
    change: { label: 'ห้องหัวมุม' },
  },
  {
    url: AMENITIES,
    name: 'AMENITY',
    entity: 'amenity',
    items: [
      { code: 'z', label: 'ไวไฟ', icon: 'Wifi' },
      { code: 'b', label: 'แอร์', icon: 'AirVent' },
      { code: 'a', label: 'เตียง', icon: 'BedDouble' },
    ],
    change: { label: 'อินเทอร์เน็ต' },
  },
  {
    url: FEES,
    name: 'MOVE_IN_FEE',
    entity: 'move_in_fee',
    items: [
      { label: 'ค่าทำสัญญา', amountSatang: 50_000, roomTypeId: null },
      { label: 'ค่ากุญแจ', amountSatang: 0, roomTypeId: null },
      { label: 'ค่าทำความสะอาด', amountSatang: 30_000, roomTypeId: null },
    ],
    change: { amountSatang: 70_000 },
  },
  {
    url: PLACES,
    name: 'NEARBY_PLACE',
    entity: 'nearby_place',
    items: [
      { name: 'สถานี', category: 'transit', distanceM: 350, note: 'ทางออก 2' },
      { name: 'ตลาด', category: 'food', distanceM: null, note: null },
      { name: 'วัด', category: 'อื่น ๆ', distanceM: 0, note: null },
    ],
    change: { distanceM: 400, note: '' },
  },
])('$url (AC-42)', ({ url, name, entity, items, change }) => {
  const list = () => client.ok<{ id: string }[]>('GET', url);
  const createAll = async () => {
    const created: { id: string }[] = [];
    for (const item of items) created.push(await client.ok<{ id: string }>('POST', url, item));
    return created;
  };

  it('creates at the end, changes, reorders and deletes, with one audit row each', async () => {
    const created = await createAll();
    expect(created).toMatchObject(items);
    expect(await list()).toEqual(created);

    const [first, second, third] = created;
    if (!first || !second || !third) throw new Error('three items expected');
    const changed = await client.ok('PATCH', `${url}/${first.id}`, change);
    expect(changed).toEqual({ ...first, ...change, ...('note' in change ? { note: null } : {}) });

    const ids = [third.id, first.id, second.id];
    const ordered = await client.ok<{ id: string }[]>('PUT', `${url}/order`, { ids });
    expect(ordered.map(({ id }) => id)).toEqual(ids);
    expect(await list()).toEqual(ordered);

    expect(await client.ok('DELETE', `${url}/${first.id}`)).toEqual({ result: 'DELETED' });
    expect((await list()).map(({ id }) => id)).toEqual([third.id, second.id]);
    const audit = await client.audit();
    expect(audit.map(({ action }) => action).sort()).toEqual(
      [...Array<string>(3).fill('CREATED'), 'DELETED', 'REORDERED', 'UPDATED'].map(
        (what) => `${name}_${what}`,
      ),
    );
    expect(audit).toContainEqual({
      action: `${name}_UPDATED`,
      entity,
      entityId: first.id,
      data: { fields: Object.keys(change).sort() },
    });
  });

  it('refuses an order that is not exactly the list, and keeps the old one', async () => {
    const [first, second, third] = await createAll();
    const before = await list();
    for (const ids of [
      [third?.id, first?.id],
      [third?.id, first?.id, UNKNOWN],
      [third?.id, second?.id, first?.id, UNKNOWN],
    ]) {
      const res = await client.send('PUT', `${url}/order`, { ids });
      expect(errorOf(res)).toMatchObject({ status: 409, code: 'LIST_CHANGED' });
    }
    expect(await list()).toEqual(before);
  });

  it('ends in one of the two orders when two admins reorder at once', async () => {
    const ids = (await createAll()).map(({ id }) => id);
    const reversed = [...ids].reverse();
    const answers = await Promise.all(
      [ids, reversed].map((order) => client.send('PUT', `${url}/order`, { ids: order })),
    );
    expect(answers.map((res) => res.statusCode)).toEqual([200, 200]);
    expect([ids, reversed]).toContainEqual((await list()).map(({ id }) => id));
  });

  it('answers 404 for an unknown id and 400 for an empty change or unknown field', async () => {
    const [first] = await createAll();
    for (const id of [UNKNOWN, 'not-an-id']) {
      expect(errorOf(await client.send('PATCH', `${url}/${id}`, change)).status).toBe(404);
      expect(errorOf(await client.send('DELETE', `${url}/${id}`)).status).toBe(404);
    }
    for (const body of [{}, { ...change, sortOrder: 1 }]) {
      const res = await client.send('PATCH', `${url}/${first?.id}`, body);
      expect(errorOf(res)).toEqual(invalid('root'));
    }
  });
});

describe('highlight tags', () => {
  it('are archived while a room has them: hidden on the site, kept on the room, restorable', async () => {
    const tag = await client.ok<RoomTag>('POST', TAGS, { label: 'ห้องมุม' });
    const { id: roomId } = await createRoom(t.db, { number: '301' });
    await t.db.insert(roomTagAssignments).values({ roomId, tagId: tag.id });
    expect((await room('301')).tags).toEqual(['ห้องมุม']);

    expect(await client.ok('DELETE', `${TAGS}/${tag.id}`)).toEqual({ result: 'ARCHIVED' });
    expect((await room('301')).tags).toEqual([]);
    expect(await client.ok('GET', TAGS)).toEqual([{ ...tag, archived: true, roomCount: 1 }]);
    expect(await t.db.select().from(roomTagAssignments)).toHaveLength(1);

    await client.ok('PATCH', `${TAGS}/${tag.id}`, { archived: false });
    expect((await room('301')).tags).toEqual(['ห้องมุม']);
  });

  it('wait for a room that is getting the tag at this moment, and are then archived', async () => {
    const { id: roomId } = await createRoom(t.db);
    const tag = await createRoomTag(t.db);
    const { deletion } = await t.db.transaction(async (tx) => {
      await tx.insert(roomTagAssignments).values({ roomId, tagId: tag.id });
      const request = client.ok('DELETE', `${TAGS}/${tag.id}`);
      expect(await stateOf(request)).toBe('waiting');
      return { deletion: request };
    });
    expect(await deletion).toEqual({ result: 'ARCHIVED' });
    expect(await t.db.select().from(roomTagAssignments)).toHaveLength(1);
  });

  it('are not reordered past one that is being added at this moment', async () => {
    const tag = await createRoomTag(t.db);
    const { reorder } = await t.db.transaction(async (tx) => {
      await lockList(tx, roomTags);
      await createRoomTag(tx);
      const request = client.send('PUT', `${TAGS}/order`, { ids: [tag.id] });
      expect(await stateOf(request)).toBe('waiting');
      return { reorder: request };
    });
    expect(errorOf(await reorder)).toMatchObject({ status: 409, code: 'LIST_CHANGED' });
  });
});

describe('amenities', () => {
  it('leave the rooms that had them when they are deleted', async () => {
    const amenity = await createAmenity(t.db, { icon: 'Wifi', labelTh: 'ไวไฟ' });
    const { id: roomId } = await createRoom(t.db, { number: '301' });
    await t.db.insert(roomAmenities).values({ roomId, amenityId: amenity.id });
    expect((await room('301')).amenities).toHaveLength(1);
    await client.ok('DELETE', `${AMENITIES}/${amenity.id}`);
    expect((await room('301')).amenities).toEqual([]);
  });

  it('need an icon of the allowlist and a code of their own', async () => {
    const wifi = { code: 'wifi', label: 'ไวไฟ', icon: 'Wifi' };
    await client.ok<Amenity>('POST', AMENITIES, wifi);
    const icon = await client.send('POST', AMENITIES, { ...wifi, code: 'x', icon: '<svg>' });
    expect(errorOf(icon)).toEqual(invalid('icon'));
    expect(errorOf(await client.send('POST', AMENITIES, wifi))).toEqual({
      status: 409,
      code: 'DUPLICATE_CODE',
      fields: ['code'],
    });
  });
});

describe('move-in fees', () => {
  it('change what a room costs at once, for one type or for all', async () => {
    const [air, fan] = [await createRoomType(t.db), await createRoomType(t.db)];
    const price = { monthlyRentSatang: 400_000, depositSatang: 800_000 };
    await createRoom(t.db, { number: '301', roomTypeId: air.id, ...price });
    await createRoom(t.db, { number: '302', roomTypeId: fan.id, ...price });
    const totals = async () => [
      (await room('301')).moveInCost.totalSatang,
      (await room('302')).moveInCost.totalSatang,
    ];
    expect(await totals()).toEqual([1_200_000, 1_200_000]);

    await client.ok('POST', FEES, { label: 'ค่าทำสัญญา', amountSatang: 50_000 });
    const key = { label: 'ค่ากุญแจ', amountSatang: 20_000, roomTypeId: air.id };
    const { id } = await client.ok<MoveInFeeItem>('POST', FEES, key);
    expect(await totals()).toEqual([1_270_000, 1_250_000]);
    await client.ok('PATCH', `${FEES}/${id}`, { roomTypeId: null, amountSatang: 30_000 });
    expect(await totals()).toEqual([1_280_000, 1_280_000]);
  });

  it.each<[object, string]>([
    [{ label: 'ค่ากุญแจ', amountSatang: 150_050 }, 'amountSatang'],
    [{ label: 'ค่ากุญแจ', amountSatang: -100 }, 'amountSatang'],
    [{ label: 'ค่ากุญแจ' }, 'amountSatang'],
    [{ label: '', amountSatang: 100 }, 'label'],
    [{ label: 'ค่ากุญแจ', amountSatang: 100, roomTypeId: UNKNOWN }, 'roomTypeId'],
  ])('refuse %j', async (body, field) => {
    expect(errorOf(await client.send('POST', FEES, body))).toEqual(invalid(field));
    expect(await client.ok('GET', FEES)).toEqual([]);
  });
});

it('nearby places show on the site in their order, and refuse a negative distance', async () => {
  const market = { name: 'ตลาด', category: 'food', distanceM: 600, note: null };
  await client.ok<NearbyPlace>('POST', PLACES, market);
  expect((await client.ok<PublicSite>('GET', '/api/public/site')).nearbyPlaces).toEqual([market]);
  const res = await client.send('POST', PLACES, { ...market, distanceM: -1 });
  expect(errorOf(res)).toEqual(invalid('distanceM'));
});
