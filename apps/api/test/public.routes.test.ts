import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  dataEnvelope,
  PLACEHOLDER_SRC,
  type PublicRoomDetail,
  type PublicRooms,
  publicRoomDetailSchema,
  publicRoomsSchema,
  type PublicSite,
  publicSiteSchema,
  publicRoomSuggestionsSchema,
  type PublicSitemap,
  publicSitemapSchema,
  publicRoomTypesSchema,
} from '@tew-resident/shared/schemas/public';
import { eq, inArray, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { buildApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import {
  dormImages,
  floors,
  moveInFees,
  nearbyPlaces,
  roomAmenities,
  roomTagAssignments,
  roomTypeAmenities,
  roomTypes,
  rooms,
  settings,
  tenancies,
} from '../src/db/schema';
import { createFilesService, type FilesService } from '../src/modules/files/service';
import { planRooms, readSeedConfig } from '../src/seed/config-schema';
import { seedDatabase } from '../src/seed/load';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { PUBLIC_VARIANTS } from '../src/storage/uploads';
import { useTestDb } from './db';
import {
  createAmenity,
  createBooking,
  createFile,
  createFloor,
  createPhoto,
  createRoom,
  createRoomTag,
  createRoomType,
  createTenancy,
  type Floor,
  type RoomType,
} from './factories';

const t = useTestDb();

const SEED_DIR = path.resolve(import.meta.dirname, '../seed');
const CONFIGS = {
  example: path.join(SEED_DIR, 'dorm.example.json'),
  alt: path.join(SEED_DIR, 'dorm.alt.json'),
};

let root: string;
let files: FilesService;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-public-test-'));
  files = createFilesService({ db: t.db, storage: createLocalStorageDriver(root) });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function buildTestApp(env: Record<string, string> = {}) {
  return buildApp(
    loadEnv({
      DATABASE_URL: t.url,
      UPLOADS_DIR: root,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      ...env,
    }),
    { db: t.db },
  );
}

type ErrorBody = { error: { code: string; message: string; fields?: Record<string, string> } };

/** GETs `url` and checks the body against the public contract (strict, so no extra key). */
async function getData<Schema extends z.ZodType>(
  url: string,
  schema: Schema,
  app = buildTestApp(),
): Promise<{ res: LightMyRequestResponse; data: z.output<Schema> }> {
  const res = await app.inject({ method: 'GET', url });
  expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  const body = dataEnvelope(schema).parse(res.json()) as { data: z.output<Schema> };
  return { res, data: body.data };
}

const getRooms = (query = '', app?: ReturnType<typeof buildTestApp>) =>
  getData(`/api/public/rooms${query}`, publicRoomsSchema, app).then(({ data }) => data);
const getRoom = (number: string) =>
  getData(`/api/public/rooms/${number}`, publicRoomDetailSchema).then(({ data }) => data);

const numbersOf = (data: PublicRooms) =>
  data.floors.map((floor) => ({
    floor: floor.number,
    rooms: floor.rooms.map((room) => room.number),
    availableCount: floor.availableCount,
    totalCount: floor.totalCount,
  }));

describe('GET /api/public/rooms with a seeded dorm (AC-1)', () => {
  it.each(Object.entries(CONFIGS))(
    '%s config: every floor from the top, every room in order, X/Y from the status view',
    async (_name, configPath) => {
      const config = await readSeedConfig(configPath);
      await seedDatabase({ db: t.db, files }, config, { demoActivity: true, photos: false });

      const data = await getRooms();
      const planned = planRooms(config);
      const floorNumbers = config.floors.map((floor) => floor.number).sort((a, b) => b - a);

      expect(data.floors.map((floor) => floor.number)).toEqual(floorNumbers);
      expect(data.floorOptions).toEqual(
        floorNumbers.map((number) => ({
          number,
          label: config.floors.find((floor) => floor.number === number)?.label ?? `ชั้น ${number}`,
        })),
      );

      const view = await t.db.execute<{ number: string; status: string }>(sql`
        SELECT r.number, v.status::text AS status
        FROM room_status_view v JOIN rooms r ON r.id = v.room_id`);
      const statusOf = new Map(view.rows.map((row) => [row.number, row.status]));

      for (const floor of data.floors) {
        const expected = planned.filter((room) => room.floorNumber === floor.number);
        expect(floor.rooms.map((room) => room.number)).toEqual(expected.map((room) => room.number));
        expect(floor.totalCount).toBe(expected.length);
        expect(floor.availableCount).toBe(
          expected.filter((room) => statusOf.get(room.number) === 'AVAILABLE').length,
        );
        for (const room of floor.rooms) expect(room.status).toBe(statusOf.get(room.number));
      }
      expect(data.summary).toEqual({
        totalCount: planned.length,
        availableCount: [...statusOf.values()].filter((status) => status === 'AVAILABLE').length,
      });
      // Demo activity shows every status.
      const statuses = new Set(data.floors.flatMap((floor) => floor.rooms.map((r) => r.status)));
      expect([...statuses].sort()).toEqual(['AVAILABLE', 'MAINTENANCE', 'OCCUPIED', 'RESERVED']);
    },
  );
});

/**
 *   ชั้น 2: 201 air 4,500 AVAILABLE · 202 fan 3,500 OCCUPIED · 203 air 6,000 MAINTENANCE
 *   ชั้น 1: 101 fan 3,000 AVAILABLE · 102 air 4,500 RESERVED
 */
async function smallDorm() {
  const floor1 = await createFloor(t.db, { number: 1, label: 'ชั้น 1' });
  const floor2 = await createFloor(t.db, { number: 2, label: 'ชั้น 2' });
  const fan = await createRoomType(t.db, { code: 'fan', nameTh: 'ห้องพัดลม', sortOrder: 0 });
  const air = await createRoomType(t.db, { code: 'air', nameTh: 'ห้องแอร์', sortOrder: 1 });
  const room = (floor: Floor, type: RoomType, number: string, baht: number, sortOrder: number) =>
    createRoom(t.db, {
      floorId: floor.id,
      roomTypeId: type.id,
      number,
      monthlyRentSatang: baht * 100,
      depositSatang: baht * 200,
      sortOrder,
    });
  const r101 = await room(floor1, fan, '101', 3000, 0);
  const r102 = await room(floor1, air, '102', 4500, 1);
  const r201 = await room(floor2, air, '201', 4500, 0);
  const r202 = await room(floor2, fan, '202', 3500, 1);
  const r203 = await room(floor2, air, '203', 6000, 2);
  await createBooking(t.db, { roomId: r102.id });
  await createTenancy(t.db, { roomId: r202.id });
  await t.db.update(rooms).set({ isUnderMaintenance: true }).where(eq(rooms.id, r203.id));
  return { floor1, floor2, fan, air, r101, r102, r201, r202, r203 };
}

describe('GET /api/public/rooms filters (AC-2)', () => {
  it('without filters lists both floors from the top, rooms by sort order', async () => {
    await smallDorm();
    const data = await getRooms();
    expect(numbersOf(data)).toEqual([
      { floor: 2, rooms: ['201', '202', '203'], availableCount: 1, totalCount: 3 },
      { floor: 1, rooms: ['101', '102'], availableCount: 1, totalCount: 2 },
    ]);
    expect(data.summary).toEqual({ availableCount: 2, totalCount: 5 });
    expect(data.floors[0]?.rooms.map((room) => room.status)).toEqual([
      'AVAILABLE',
      'OCCUPIED',
      'MAINTENANCE',
    ]);
  });

  it('orders rooms by sort order, then by number length and number', async () => {
    const floor = await createFloor(t.db, { number: 9 });
    for (const number of ['910', '99', '902', '901']) {
      await createRoom(t.db, { floorId: floor.id, number, sortOrder: number === '99' ? 1 : 0 });
    }
    const data = await getRooms();
    expect(data.floors[0]?.rooms.map((room) => room.number)).toEqual(['901', '902', '910', '99']);
  });

  it('filters by type; the counts follow the type filter', async () => {
    await smallDorm();
    expect(numbersOf(await getRooms('?type=air'))).toEqual([
      { floor: 2, rooms: ['201', '203'], availableCount: 1, totalCount: 2 },
      { floor: 1, rooms: ['102'], availableCount: 0, totalCount: 1 },
    ]);
  });

  it('filters by price in baht, both ends included', async () => {
    await smallDorm();
    expect(numbersOf(await getRooms('?min=4000&max=4500'))).toEqual([
      { floor: 2, rooms: ['201'], availableCount: 1, totalCount: 1 },
      { floor: 1, rooms: ['102'], availableCount: 0, totalCount: 1 },
    ]);
    expect(numbersOf(await getRooms('?min=6000')).map((floor) => floor.rooms)).toEqual([
      ['203'],
      [],
    ]);
  });

  it('available=1 hides the other rooms but not from the counts (A5)', async () => {
    await smallDorm();
    const data = await getRooms('?available=1');
    expect(numbersOf(data)).toEqual([
      { floor: 2, rooms: ['201'], availableCount: 1, totalCount: 3 },
      { floor: 1, rooms: ['101'], availableCount: 1, totalCount: 2 },
    ]);
    expect(data.summary).toEqual({ availableCount: 2, totalCount: 5 });
  });

  it('floor shows only that floor; the floor chips keep every floor', async () => {
    await smallDorm();
    const data = await getRooms('?floor=1');
    expect(numbersOf(data)).toEqual([
      { floor: 1, rooms: ['101', '102'], availableCount: 1, totalCount: 2 },
    ]);
    expect(data.summary).toEqual({ availableCount: 1, totalCount: 2 });
    expect(data.floorOptions).toEqual([
      { number: 2, label: 'ชั้น 2' },
      { number: 1, label: 'ชั้น 1' },
    ]);
  });

  it('combines every filter', async () => {
    await smallDorm();
    expect(numbersOf(await getRooms('?floor=2&type=air&min=4000&max=5000&available=1'))).toEqual([
      { floor: 2, rooms: ['201'], availableCount: 1, totalCount: 1 },
    ]);
  });

  it('answers 200 with nothing for a filter that matches nothing', async () => {
    await smallDorm();
    const none = await getRooms('?floor=99');
    expect(none.floors).toEqual([]);
    expect(none.summary).toEqual({ availableCount: 0, totalCount: 0 });

    const unknownType = await getRooms('?type=unknown');
    expect(numbersOf(unknownType)).toEqual([
      { floor: 2, rooms: [], availableCount: 0, totalCount: 0 },
      { floor: 1, rooms: [], availableCount: 0, totalCount: 0 },
    ]);
  });

  it('ignores empty and unknown parameters (view belongs to the web page)', async () => {
    await smallDorm();
    const data = await getRooms('?view=plan&floor=&type=&min=&max=&available=');
    expect(data.summary).toEqual({ availableCount: 2, totalCount: 5 });
  });

  it.each([
    ['?min=abc', 'min'],
    ['?min=-1', 'min'],
    ['?min=1e9', 'min'],
    ['?min=21474837', 'min'],
    ['?max=99999999', 'max'],
    ['?min=5000&max=3000', 'max'],
    ['?available=2', 'available'],
    ['?floor=two', 'floor'],
    ['?floor=1&floor=2', 'floor'],
    ['?type=%3Cscript%3E', 'type'],
  ])('rejects %s with 400 VALIDATION and a Thai message for %s', async (query, field) => {
    const res = await buildTestApp().inject({ method: 'GET', url: `/api/public/rooms${query}` });
    expect(res.statusCode).toBe(400);
    expect(res.headers['cache-control']).toBe('no-store');
    const { error } = res.json<ErrorBody>();
    expect(error.code).toBe('VALIDATION');
    expect(Object.keys(error.fields ?? {})).toEqual([field]);
    expect(error.fields?.[field]).toMatch(/[฀-๿]/);
  });
});

describe('GET /api/public/rooms at the price limit', () => {
  it('answers 200 for the largest price the database can compare', async () => {
    await smallDorm();
    expect((await getRooms('?max=21474836')).summary.totalCount).toBe(5);
    expect((await getRooms('?min=21474836')).summary.totalCount).toBe(0);
  });
});

describe('fresh data on every request (AC-5, AC-39)', () => {
  it('shows a database change on the very next request, never from a cache', async () => {
    const { r101, r201 } = await smallDorm();
    const app = buildTestApp();
    expect((await getRooms('', app)).summary.availableCount).toBe(2);

    await t.db.update(rooms).set({ isUnderMaintenance: true }).where(eq(rooms.id, r101.id));
    await createBooking(t.db, { roomId: r201.id, holdExpiresAt: sql`now() - interval '1 second'` });
    const after = await getRooms('', app);
    expect(after.summary.availableCount).toBe(1);
    expect(after.floors[1]?.rooms[0]?.status).toBe('MAINTENANCE');
    // A PENDING booking whose hold has passed no longer reserves the room, without any worker.
    expect(after.floors[0]?.rooms[0]?.status).toBe('AVAILABLE');
  });

  it('drops an archived room from every count, list, detail and the sitemap at once', async () => {
    const { r201 } = await smallDorm();
    const app = buildTestApp();
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.id, r201.id));

    const data = await getRooms('', app);
    expect(numbersOf(data)[0]).toEqual({
      floor: 2,
      rooms: ['202', '203'],
      availableCount: 0,
      totalCount: 2,
    });
    expect((await app.inject({ method: 'GET', url: '/api/public/rooms/201' })).statusCode).toBe(
      404,
    );
    const { data: site } = await getData('/api/public/site', publicSiteSchema, app);
    expect(site.rooms).toEqual({ availableCount: 1, totalCount: 4 });
    const { data: sitemap } = await getData('/api/public/sitemap', publicSitemapSchema, app);
    expect(sitemap.rooms.map((room) => room.number).sort()).toEqual(['101', '102', '202', '203']);
  });

  it('hides an archived floor', async () => {
    const { floor1 } = await smallDorm();
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.floorId, floor1.id));
    await t.db
      .update(floors)
      .set({ archivedAt: sql`now()` })
      .where(eq(floors.id, floor1.id));
    const data = await getRooms();
    expect(data.floors.map((floor) => floor.number)).toEqual([2]);
    expect(data.floorOptions.map((floor) => floor.number)).toEqual([2]);
  });

  it('sends Cache-Control: no-store on every public endpoint, errors included', async () => {
    await smallDorm();
    const app = buildTestApp();
    for (const url of [
      '/api/public/site',
      '/api/public/room-types',
      '/api/public/rooms',
      '/api/public/rooms/101',
      '/api/public/rooms/9999',
      '/api/public/rooms?min=abc',
      '/api/public/sitemap',
      '/api/public/room-suggestions',
      '/api/public/room-suggestions?limit=99',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers['cache-control'], url).toBe('no-store');
    }
  });
});

/** Room 301 (air, floor 3) with everything the detail page shows. */
async function room301() {
  await t.db
    .update(settings)
    .set({ dormName: 'หอพักทดสอบ', waterRateSatang: 1800, electricRateSatang: 800 })
    .where(eq(settings.id, 1));
  const floor = await createFloor(t.db, { number: 3, label: 'ชั้น 3' });
  const plan = await createFile(t.db, { variants: [...PUBLIC_VARIANTS] });
  const air = await createRoomType(t.db, {
    code: 'air',
    nameTh: 'ห้องแอร์',
    description: 'ห้องแอร์ เฟอร์นิเจอร์ครบ',
    tourUrl: 'https://example.com/tour/air',
    floorPlanFileId: plan.id,
  });
  const studio = await createRoomType(t.db, { code: 'studio', nameTh: 'สตูดิโอ' });
  const room = await createRoom(t.db, {
    floorId: floor.id,
    roomTypeId: air.id,
    number: '301',
    sizeSqm: 24,
    monthlyRentSatang: 450_000,
    depositSatang: 900_000,
    note: 'ห้องมุม ลมดี',
  });
  await t.db.insert(moveInFees).values([
    { labelTh: 'ค่าทำความสะอาด', amountSatang: 50_000, roomTypeId: null, sortOrder: 0 },
    { labelTh: 'ค่าคีย์การ์ดสตูดิโอ', amountSatang: 30_000, roomTypeId: studio.id, sortOrder: 1 },
  ]);

  // Catalog order: air 0, balcony 1, wifi 2, fridge 3, tv 4. "wifi" has an icon off the allowlist.
  const amenity = (code: string, icon: string, sortOrder: number) =>
    createAmenity(t.db, { code, labelTh: `ป้าย ${code}`, icon, sortOrder });
  const airCon = await amenity('air', 'AirVent', 0);
  const balcony = await amenity('balcony', 'Sun', 1);
  const wifi = await amenity('wifi', 'wifi', 2);
  const fridge = await amenity('fridge', 'Refrigerator', 3);
  const tv = await amenity('tv', 'Tv', 4);
  await t.db
    .insert(roomTypeAmenities)
    .values([airCon, wifi, tv].map((a) => ({ roomTypeId: air.id, amenityId: a.id })));
  // balcony and fridge are the room's own; air is on both and must show once.
  await t.db
    .insert(roomAmenities)
    .values([balcony, fridge, airCon].map((a) => ({ roomId: room.id, amenityId: a.id })));

  const corner = await createRoomTag(t.db, { labelTh: 'ห้องมุม', sortOrder: 1 });
  const view = await createRoomTag(t.db, { labelTh: 'วิวดี', sortOrder: 0 });
  const hidden = await createRoomTag(t.db, { labelTh: 'เลิกใช้', archivedAt: new Date() });
  await t.db
    .insert(roomTagAssignments)
    .values([corner, view, hidden].map((tag) => ({ roomId: room.id, tagId: tag.id })));
  return { floor, air, studio, room, plan };
}

describe('GET /api/public/rooms/:roomNumber (AC-3, AC-42)', () => {
  it('returns every field of the room page', async () => {
    const { plan } = await room301();
    const detail = await getRoom('301');

    expect(detail).toMatchObject({
      number: '301',
      floor: { number: 3, label: 'ชั้น 3' },
      typeCode: 'air',
      typeName: 'ห้องแอร์',
      typeDescription: 'ห้องแอร์ เฟอร์นิเจอร์ครบ',
      sizeSqm: 24,
      rentSatang: 450_000,
      depositSatang: 900_000,
      status: 'AVAILABLE',
      tags: ['วิวดี', 'ห้องมุม'],
      rates: { waterSatangPerUnit: 1800, electricSatangPerUnit: 800 },
      floorPlan: { src: `/media/${plan.id}`, alt: 'แปลนห้องแอร์' },
      tourUrl: 'https://example.com/tour/air',
    });
    expect(detail).not.toHaveProperty('note');
    expect(detail.amenities).toEqual([
      { code: 'air', label: 'ป้าย air', icon: 'AirVent' },
      { code: 'balcony', label: 'ป้าย balcony', icon: 'Sun' },
      { code: 'wifi', label: 'ป้าย wifi', icon: 'Check' },
      { code: 'fridge', label: 'ป้าย fridge', icon: 'Refrigerator' },
      { code: 'tv', label: 'ป้าย tv', icon: 'Tv' },
    ]);
  });

  it('breaks down the move-in cost: 4,500 + 9,000 + 500 = 14,000 baht (AC-42)', async () => {
    await room301();
    const detail = await getRoom('301');
    expect(detail.moveInCost).toEqual({
      items: [
        { label: 'ค่าเช่าเดือนแรก', amountSatang: 450_000 },
        { label: 'เงินประกัน', amountSatang: 900_000 },
        { label: 'ค่าทำความสะอาด', amountSatang: 50_000 },
      ],
      totalSatang: 1_400_000,
    });
  });

  it('the room card has the same move-in total and its first 4 amenities in catalog order', async () => {
    await room301();
    const card = (await getRooms()).floors[0]?.rooms[0];
    expect(card?.moveInTotalSatang).toBe(1_400_000);
    expect(card?.amenities.map((amenity) => amenity.code)).toEqual([
      'air',
      'balcony',
      'wifi',
      'fridge',
    ]);
    expect(card?.amenities[2]?.icon).toBe('Check');
    expect(card?.tags).toEqual(['วิวดี', 'ห้องมุม']);
  });

  it("prefers the room's own tour link and treats a missing one as null", async () => {
    const { room, air } = await room301();
    await t.db
      .update(rooms)
      .set({ tourUrl: 'https://example.com/tour/301' })
      .where(eq(rooms.id, room.id));
    expect((await getRoom('301')).tourUrl).toBe('https://example.com/tour/301');

    await t.db.update(rooms).set({ tourUrl: null }).where(eq(rooms.id, room.id));
    await t.db
      .update(roomTypes)
      .set({ tourUrl: null, floorPlanFileId: null })
      .where(eq(roomTypes.id, air.id));
    const detail = await getRoom('301');
    expect(detail.tourUrl).toBeNull();
    expect(detail.floorPlan).toBeNull();
  });

  it.each([
    ['a room that does not exist', '9999'],
    ['an encoded dot-dot', '%2e%2e'],
    ['a number with SQL in it', '301%3Bdrop'],
    ['a 200-character number', 'A'.repeat(200)],
    ['a number with a space', '30%201'],
  ])('answers 404 NOT_FOUND for %s', async (_case, number) => {
    await room301();
    const res = await buildTestApp().inject({ method: 'GET', url: `/api/public/rooms/${number}` });
    expect(res.statusCode).toBe(404);
    expect(res.json<ErrorBody>().error.code).toBe('NOT_FOUND');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('finds a room whatever the letter case and answers with its stored number (AC-18)', async () => {
    await createRoom(t.db, { number: 'A101' });
    await createRoom(t.db, { number: 'b-2' });
    expect((await getRoom('a101')).number).toBe('A101');
    expect((await getRoom('A101')).number).toBe('A101');
    expect((await getRoom('B-2')).number).toBe('b-2');
  });

  it('answers 404 for an archived room', async () => {
    const { room } = await room301();
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.id, room.id));
    const res = await buildTestApp().inject({ method: 'GET', url: '/api/public/rooms/301' });
    expect(res.statusCode).toBe(404);
  });

  it('shows the status of a reserved, occupied and closed room', async () => {
    await smallDorm();
    expect((await getRoom('102')).status).toBe('RESERVED');
    expect((await getRoom('202')).status).toBe('OCCUPIED');
    expect((await getRoom('203')).status).toBe('MAINTENANCE');
  });
});

describe('gallery and cover (AC-40, AC-43)', () => {
  const publicFile = () => createFile(t.db, { variants: [...PUBLIC_VARIANTS] });

  async function typeWithPhotos(code: string, specs: { cover?: boolean; category?: string }[]) {
    const type = await createRoomType(t.db, { code, nameTh: `ห้อง${code}` });
    const made = [];
    for (const [sortOrder, spec] of specs.entries()) {
      made.push(
        await createPhoto(t.db, {
          roomId: null,
          roomTypeId: type.id,
          fileId: (await publicFile()).id,
          sortOrder,
          isCover: spec.cover ?? false,
          category: (spec.category ?? 'ROOM') as 'ROOM',
        }),
      );
    }
    return { type, photos: made };
  }

  async function roomWithPhotos(
    number: string,
    type: RoomType,
    specs: { cover?: boolean; sortOrder: number; alt?: string; caption?: string }[],
  ) {
    const room = await createRoom(t.db, { number, roomTypeId: type.id, sizeSqm: 24 });
    const made = [];
    for (const spec of specs) {
      made.push(
        await createPhoto(t.db, {
          roomId: room.id,
          fileId: (await publicFile()).id,
          sortOrder: spec.sortOrder,
          isCover: spec.cover ?? false,
          altText: spec.alt ?? null,
          caption: spec.caption ?? null,
        }),
      );
    }
    return { room, photos: made };
  }

  it('puts the cover first, then room photos, then room type photos, each by sort order', async () => {
    const { type, photos: typePhotos } = await typeWithPhotos('air', [
      { category: 'BATHROOM' },
      { cover: true },
    ]);
    const { photos: own } = await roomWithPhotos('301', type, [
      { sortOrder: 0, caption: 'มุมเตียง' },
      { sortOrder: 1, cover: true, alt: 'ห้อง 301 มองจากประตู' },
    ]);
    const [first, cover] = own;
    const [bathroom, typeCover] = typePhotos;

    const detail = await getRoom('301');
    expect(detail.gallery.map((item) => item.src)).toEqual(
      [cover, first, bathroom, typeCover].map((photo) => `/media/${photo?.fileId}`),
    );
    expect(detail.gallery[0]).toEqual({
      src: `/media/${cover?.fileId}`,
      alt: 'ห้อง 301 มองจากประตู',
      category: 'ROOM',
      caption: null,
    });
    // Generated alt texts: room photos name the room, type photos the type and category.
    expect(detail.gallery[1]).toMatchObject({ alt: 'ห้อง 301 air 24 ตร.ม.', caption: 'มุมเตียง' });
    expect(detail.gallery[2]).toMatchObject({
      alt: 'ห้องair 24 ตร.ม. – ห้องน้ำ',
      category: 'BATHROOM',
    });
    expect(detail.cover).toEqual({ src: `/media/${cover?.fileId}`, alt: 'ห้อง 301 มองจากประตู' });
    expect(detail.ogImage).toBe(`/media/${cover?.fileId}/og.jpg`);
  });

  it('falls back in 5 steps, the same on the card, the gallery and og:image', async () => {
    await t.db.update(settings).set({ dormName: 'หอพักทดสอบ' }).where(eq(settings.id, 1));
    const withCover = await typeWithPhotos('a', [{}, { cover: true }]);
    const withoutCover = await typeWithPhotos('b', [{}, {}]);
    const bare = await createRoomType(t.db, { code: 'c', nameTh: 'ห้องc' });

    // 1. the room's cover
    const r1 = await roomWithPhotos('1', withCover.type, [
      { sortOrder: 0 },
      { sortOrder: 1, cover: true },
    ]);
    // 2. the room's first photo by sort order
    const r2 = await roomWithPhotos('2', withCover.type, [{ sortOrder: 5 }, { sortOrder: 2 }]);
    // 3. the type's cover
    await roomWithPhotos('3', withCover.type, []);
    // 4. the type's first photo
    await roomWithPhotos('4', withoutCover.type, []);
    // 5. the placeholder
    await roomWithPhotos('5', bare, []);

    const expected: Record<string, string> = {
      '1': `/media/${r1.photos[1]?.fileId}`,
      '2': `/media/${r2.photos[1]?.fileId}`,
      '3': `/media/${withCover.photos[1]?.fileId}`,
      '4': `/media/${withoutCover.photos[0]?.fileId}`,
      '5': PLACEHOLDER_SRC,
    };

    const cards = (await getRooms()).floors.flatMap((floor) => floor.rooms);
    for (const [number, src] of Object.entries(expected)) {
      const detail = await getRoom(number);
      expect(detail.cover.src, `room ${number}`).toBe(src);
      expect(detail.gallery[0]?.src, `room ${number}`).toBe(src);
      expect(cards.find((card) => card.number === number)?.cover, `room ${number}`).toEqual(
        detail.cover,
      );
      expect(detail.ogImage).toBe(`${src}/og.jpg`);
    }

    const placeholder = await getRoom('5');
    expect(placeholder.gallery).toEqual([
      { src: PLACEHOLDER_SRC, alt: 'หอพักทดสอบ', category: null, caption: null },
    ]);
  });

  it('uses the placeholder og:image when the cover has no og.jpg variant', async () => {
    const type = await createRoomType(t.db, { code: 'x' });
    const room = await createRoom(t.db, { number: '7', roomTypeId: type.id });
    const file = await createFile(t.db); // variants without og.jpg
    await createPhoto(t.db, { roomId: room.id, fileId: file.id, isCover: true });
    const detail = await getRoom('7');
    expect(detail.cover.src).toBe(`/media/${file.id}`);
    expect(detail.ogImage).toBe('/media/placeholder/og.jpg');
  });
});

describe('GET /api/public/site (AC-31)', () => {
  it('returns the dorm profile, counts, price range and indexable=false by default', async () => {
    await smallDorm();
    const logo = await createFile(t.db, { kind: 'DORM_IMAGE', variants: [...PUBLIC_VARIANTS] });
    const hero = await createFile(t.db, { kind: 'DORM_IMAGE', variants: [...PUBLIC_VARIANTS] });
    await t.db
      .update(settings)
      .set({
        dormName: 'หอพักทดสอบ',
        tagline: 'ใกล้รถไฟฟ้า',
        logoFileId: logo.id,
        addressLine: '1 ถนนทดสอบ',
        province: 'กรุงเทพมหานคร',
        postalCode: '10900',
        mapUrl: 'https://maps.example.com/dorm',
        geoLat: 13.75,
        geoLng: 100.5,
        contactPhone: '020000000',
        lineId: '@dorm',
        waterRateSatang: 2000,
        electricRateSatang: 750,
      })
      .where(eq(settings.id, 1));
    await t.db.insert(dormImages).values({ fileId: hero.id, altText: 'อาคารหอพัก', sortOrder: 0 });
    await t.db.insert(nearbyPlaces).values([
      { nameTh: 'ตลาด', category: 'food', distanceM: 1200, sortOrder: 1 },
      { nameTh: 'BTS', category: 'transit', distanceM: 350, note: 'ทางออก 2', sortOrder: 0 },
    ]);

    const { data } = await getData('/api/public/site', publicSiteSchema);
    expect(data).toEqual({
      name: 'หอพักทดสอบ',
      tagline: 'ใกล้รถไฟฟ้า',
      description: null,
      logo: { src: `/media/${logo.id}`, alt: 'โลโก้หอพักทดสอบ' },
      heroImages: [{ src: `/media/${hero.id}`, alt: 'อาคารหอพัก' }],
      address: {
        line: '1 ถนนทดสอบ',
        subdistrict: null,
        district: null,
        province: 'กรุงเทพมหานคร',
        postalCode: '10900',
      },
      mapUrl: 'https://maps.example.com/dorm',
      geo: { lat: 13.75, lng: 100.5 },
      phone: '020000000',
      lineId: '@dorm',
      nearbyPlaces: [
        { name: 'BTS', category: 'transit', distanceM: 350, note: 'ทางออก 2' },
        { name: 'ตลาด', category: 'food', distanceM: 1200, note: null },
      ],
      rates: { waterSatangPerUnit: 2000, electricSatangPerUnit: 750 },
      rooms: { availableCount: 2, totalCount: 5 },
      priceRange: { minRentSatang: 300_000, maxRentSatang: 600_000 },
      indexable: false,
      features: { requireDepositSlip: false, visitsEnabled: false },
      ogImage: `/media/${hero.id}/og.jpg`,
    } satisfies PublicSite);
  });

  it('follows SITE_INDEXABLE and has no price range or images on an empty dorm', async () => {
    const { data } = await getData(
      '/api/public/site',
      publicSiteSchema,
      buildTestApp({ SITE_INDEXABLE: 'true' }),
    );
    expect(data.indexable).toBe(true);
    expect(data.priceRange).toBeNull();
    expect(data.logo).toBeNull();
    expect(data.heroImages).toEqual([]);
    expect(data.rooms).toEqual({ availableCount: 0, totalCount: 0 });
    expect(data.ogImage).toBe('/media/placeholder/og.jpg');
  });
});

describe('GET /api/public/room-types and /api/public/sitemap', () => {
  it('lists the live room types in their order for the type filter', async () => {
    await createRoomType(t.db, { code: 'studio', nameTh: 'สตูดิโอ', sortOrder: 2 });
    await createRoomType(t.db, { code: 'fan', nameTh: 'ห้องพัดลม', sortOrder: 0 });
    await createRoomType(t.db, { code: 'old', nameTh: 'เลิกใช้', archivedAt: new Date() });
    const { data } = await getData('/api/public/room-types', publicRoomTypesSchema);
    expect(data).toEqual([
      { code: 'fan', name: 'ห้องพัดลม' },
      { code: 'studio', name: 'สตูดิโอ' },
    ]);
  });

  it('lists every live room with when it last changed', async () => {
    const { r101 } = await smallDorm();
    const { data } = await getData('/api/public/sitemap', publicSitemapSchema);
    expect(data.rooms.map((room) => room.number)).toEqual(['201', '202', '203', '101', '102']);
    const before = data.rooms.find((room) => room.number === '101')?.lastModified ?? '';

    await t.db.execute(sql`SELECT pg_sleep(0.01)`);
    await t.db
      .update(rooms)
      .set({ note: 'ทาสีใหม่' })
      .where(inArray(rooms.id, [r101.id]));
    const after: PublicSitemap = (await getData('/api/public/sitemap', publicSitemapSchema)).data;
    const changed = after.rooms.find((room) => room.number === '101')?.lastModified ?? '';
    expect(Date.parse(changed)).toBeGreaterThan(Date.parse(before));
    expect(Date.parse(after.siteLastModified)).not.toBeNaN();
  });
});

describe('sitemap lastModified follows the room status (B13)', () => {
  const PAST = new Date('2026-01-01T00:00:00Z');
  const lastModifiedOf = async (number: string) => {
    const { data } = await getData('/api/public/sitemap', publicSitemapSchema);
    return data.rooms.find((room) => room.number === number)?.lastModified;
  };

  it('moves with the bookings and tenancies of that room only', async () => {
    const floor = await createFloor(t.db, { number: 1, updatedAt: PAST });
    const type = await createRoomType(t.db, { updatedAt: PAST });
    const room = (number: string) =>
      createRoom(t.db, { number, floorId: floor.id, roomTypeId: type.id, updatedAt: PAST });
    const [r101, r102] = [await room('101'), await room('102')];
    await room('103');

    await createBooking(t.db, { roomId: r101.id, updatedAt: new Date('2026-03-01T00:00:00Z') });
    await createTenancy(t.db, { roomId: r101.id, updatedAt: new Date('2026-02-01T00:00:00Z') });
    await createTenancy(t.db, { roomId: r102.id, updatedAt: new Date('2026-04-01T00:00:00Z') });

    expect(await lastModifiedOf('101')).toBe('2026-03-01T00:00:00.000Z');
    expect(await lastModifiedOf('102')).toBe('2026-04-01T00:00:00.000Z');
    expect(await lastModifiedOf('103')).toBe(PAST.toISOString());

    await t.db.update(tenancies).set({ updatedAt: new Date('2026-05-01T00:00:00Z') });
    expect(await lastModifiedOf('101')).toBe('2026-05-01T00:00:00.000Z');
  });
});

describe('GET /api/public/room-suggestions (B14)', () => {
  const suggest = async (query = '') =>
    (await getData(`/api/public/room-suggestions${query}`, publicRoomSuggestionsSchema)).data;
  const numbers = async (query = '') => (await suggest(query)).map((room) => room.number);

  /** Floor 2: 201–204, floor 1: 101–104, all available; odd rooms are fan, even ones air. */
  async function eightRooms() {
    const fan = await createRoomType(t.db, { code: 'fan', nameTh: 'ห้องพัดลม' });
    const air = await createRoomType(t.db, { code: 'air', nameTh: 'ห้องแอร์' });
    for (const number of [1, 2]) {
      const floor = await createFloor(t.db, { number, label: `ชั้น ${number}` });
      // Inserted backwards, so the order cannot come from the table.
      for (const n of [4, 3, 2, 1]) {
        await createRoom(t.db, {
          floorId: floor.id,
          roomTypeId: n % 2 === 0 ? air.id : fan.id,
          number: `${number}0${n}`,
          sortOrder: n,
        });
      }
    }
  }

  it('returns only available rooms, as the same cards as /rooms', async () => {
    await smallDorm();
    const cards = await suggest();
    expect(cards.map((room) => room.number)).toEqual(['201', '101']);
    const listed = (await getRooms('?available=1')).floors.flatMap((floor) => floor.rooms);
    expect(cards).toEqual(listed);
  });

  it('gives 6 rooms by default, from the top floor, by sort order', async () => {
    await eightRooms();
    expect(await numbers()).toEqual(['201', '202', '203', '204', '101', '102']);
    expect(await numbers('?limit=3')).toEqual(['201', '202', '203']);
    expect(await numbers('?limit=12')).toHaveLength(8);
  });

  it('puts rooms of the given type first, then the others', async () => {
    await eightRooms();
    expect(await numbers('?type=air')).toEqual(['202', '204', '102', '104', '201', '203']);
    expect(await numbers('?type=unknown&limit=2')).toEqual(['201', '202']);
  });

  it('leaves out the excluded room, whatever its letter case', async () => {
    await eightRooms();
    expect(await numbers('?limit=3&exclude=202&type=air')).toEqual(['204', '102', '104']);
    const floor = await createFloor(t.db, { number: 9 });
    await createRoom(t.db, { floorId: floor.id, number: 'A901' });
    expect(await numbers('?limit=1&exclude=a901')).toEqual(['201']);
    expect(await numbers('?limit=1&exclude=999')).toEqual(['A901']);
  });

  it('answers 200 with an empty list when nothing is available', async () => {
    expect(await suggest()).toEqual([]);
  });

  it('leaves out archived rooms and archived floors', async () => {
    const { r201, floor1 } = await smallDorm();
    await t.db.update(rooms).set({ archivedAt: new Date() }).where(eq(rooms.id, r201.id));
    await t.db.update(floors).set({ archivedAt: new Date() }).where(eq(floors.id, floor1.id));
    expect(await suggest()).toEqual([]);
  });

  it('reads at most `limit` rooms from the database', async () => {
    await eightRooms();
    const query = vi.spyOn(t.pool, 'query');
    try {
      expect(await numbers('?limit=2')).toHaveLength(2);
      const results = await Promise.all(
        query.mock.results.map(({ value }) => value as unknown as Promise<{ rows: unknown[] }>),
      );
      expect(results.length).toBeGreaterThan(0);
      for (const { rows: read } of results) expect(read.length).toBeLessThanOrEqual(2);
    } finally {
      query.mockRestore();
    }
  });

  it.each([
    ['?limit=0', 'limit'],
    ['?limit=13', 'limit'],
    ['?limit=abc', 'limit'],
    ['?limit=1&limit=2', 'limit'],
    ['?exclude=30%201', 'exclude'],
    ['?type=%3Cscript%3E', 'type'],
  ])('rejects %s with 400 VALIDATION and a Thai message for %s', async (query, field) => {
    const res = await buildTestApp().inject({
      method: 'GET',
      url: `/api/public/room-suggestions${query}`,
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json<ErrorBody>();
    expect(error.code).toBe('VALIDATION');
    expect(Object.keys(error.fields ?? {})).toEqual([field]);
    expect(error.fields?.[field]).toMatch(/[฀-๿]/);
  });
});

describe('responses match the shared contract exactly', () => {
  it('serializes every public endpoint with the strict schemas', async () => {
    await room301();
    const app = buildTestApp();
    const detail: PublicRoomDetail = (
      await getData('/api/public/rooms/301', publicRoomDetailSchema, app)
    ).data;
    expect(detail.number).toBe('301');
    // getData parsed each body with the strict schema; an extra key would have failed there.
    await getData('/api/public/site', publicSiteSchema, app);
    await getData('/api/public/room-types', publicRoomTypesSchema, app);
    await getData('/api/public/rooms', publicRoomsSchema, app);
    await getData('/api/public/sitemap', publicSitemapSchema, app);
    await getData('/api/public/room-suggestions', publicRoomSuggestionsSchema, app);
  });
});
