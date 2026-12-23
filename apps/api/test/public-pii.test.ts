import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PII_KEY_DENYLIST, PUBLIC_KEY_ALLOWLIST } from '@tew-resident/shared/schemas/public';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { bookings, dormImages, roomTypes, rooms, settings, users } from '../src/db/schema';
import { createFilesService } from '../src/modules/files/service';
import { readSeedConfig } from '../src/seed/config-schema';
import { seedDatabase } from '../src/seed/load';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { PUBLIC_VARIANTS } from '../src/storage/uploads';
import { useTestDb } from './db';
import { createBooking, createFile, createPhoto, createTenancy, createUser } from './factories';

/**
 * AC-4 / R10: personal data never leaves through the public API. Sentinel values are planted in
 * every place that holds personal data (users, bookings, tenancies, settings contacts, slips), and
 * slip files are even attached where public pictures go. No public response may contain any of
 * them, nor a key that names a person, contact, slip, user or tenant.
 */

const t = useTestDb();

const EXAMPLE_PATH = path.resolve(import.meta.dirname, '../seed/dorm.example.json');

const SENTINELS = {
  residentName: 'ทดสอบรั่วไหล-SENTINEL',
  residentEmail: 'pii-sentinel@example.test',
  residentPhone: '0891112233',
  bookerName: 'ผู้ติดต่อ-SENTINEL',
  bookerEmail: 'pii-booker-sentinel@example.test',
  bookerPhone: '0894445566',
  dormEmail: 'pii-dorm-sentinel@example.test',
  adminNotifyEmail: 'pii-admin-sentinel@example.test',
  depositInstructions: 'บัญชี-SENTINEL-123',
  roomNote: 'คุณสมชายโทรมา 0897778899 NOTE-SENTINEL',
};

/** Demo data the public must not see either (QA-P1-PII-01). */
const DEMO_MARKERS = ['example.invalid', 'ผู้ทดสอบ', '0800000', '/api/files/'];

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-public-pii-test-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function plantSentinels() {
  const files = createFilesService({ db: t.db, storage: createLocalStorageDriver(root) });
  await seedDatabase({ db: t.db, files }, await readSeedConfig(EXAMPLE_PATH), {
    demoActivity: true,
    photos: false,
  });

  // The room note is internal (spec §2): admins may write names and phone numbers in it.
  await t.db.update(rooms).set({ note: SENTINELS.roomNote });

  const [first, second, third, fourth] = await t.db
    .select({ id: rooms.id, number: rooms.number, roomTypeId: rooms.roomTypeId })
    .from(rooms)
    .where(sql`${rooms.id} IN (SELECT room_id FROM room_status_view WHERE status = 'AVAILABLE')`)
    .orderBy(rooms.number)
    .limit(4);
  if (!first || !second || !third || !fourth) throw new Error('not enough available rooms');

  const resident = await createUser(t.db, {
    fullName: SENTINELS.residentName,
    email: SENTINELS.residentEmail,
    phone: SENTINELS.residentPhone,
  });
  await createTenancy(t.db, { roomId: first.id, userId: resident.id });

  const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP', variants: [...PUBLIC_VARIANTS] });
  await createBooking(t.db, {
    roomId: second.id,
    contactName: SENTINELS.bookerName,
    contactEmail: SENTINELS.bookerEmail,
    contactPhone: SENTINELS.bookerPhone,
    depositSlipFileId: slip.id,
  });

  // Private files put where public pictures go, by mistake: none may show.
  const misplaced = await Promise.all(
    ['DEPOSIT_SLIP', 'PAYMENT_SLIP', 'MAINTENANCE_PHOTO'].map((kind) =>
      createFile(t.db, {
        kind: kind as 'DEPOSIT_SLIP',
        ownerUserId: resident.id,
        variants: [...PUBLIC_VARIANTS],
      }),
    ),
  );
  const [slipAsPhoto, paymentSlip, maintenancePhoto] = misplaced;
  await createPhoto(t.db, { roomId: third.id, fileId: slipAsPhoto?.id, isCover: true });
  await createPhoto(t.db, {
    roomId: null,
    roomTypeId: fourth.roomTypeId,
    fileId: paymentSlip?.id,
    isCover: true,
    sortOrder: -1,
  });
  await t.db
    .update(roomTypes)
    .set({ floorPlanFileId: maintenancePhoto?.id })
    .where(eq(roomTypes.id, fourth.roomTypeId));
  await t.db.insert(dormImages).values({ fileId: slip.id, altText: 'ภาพหอ', sortOrder: -1 });
  await t.db
    .update(settings)
    .set({
      logoFileId: slip.id,
      contactEmail: SENTINELS.dormEmail,
      adminNotifyEmail: SENTINELS.adminNotifyEmail,
      depositInstructions: SENTINELS.depositInstructions,
    })
    .where(eq(settings.id, 1));

  // Demo bookings and residents (ผู้ทดสอบ N, demoN@example.invalid, 0800000NNN) are there too.
  const demoBookings = await t.db.select({ id: bookings.id }).from(bookings);
  expect(demoBookings.length).toBeGreaterThan(1);
  const demoResidents = await t.db.select({ id: users.id }).from(users);
  expect(demoResidents.length).toBeGreaterThan(1);

  return {
    privateFileIds: [slip.id, ...misplaced.map((file) => file?.id ?? '')],
    roomNumbers: (await t.db.select({ number: rooms.number }).from(rooms)).map((r) => r.number),
  };
}

/** Every key path of a JSON value, array items as `*`. */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value))
    return value.flatMap((item) => keyPaths(item, prefix ? `${prefix}.*` : '*'));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const keyPath = prefix ? `${prefix}.${key}` : key;
    return [keyPath, ...keyPaths(child, keyPath)];
  });
}

describe('public API and personal data (AC-4, R10)', () => {
  it('no public response contains a sentinel, a demo contact or a private file id', async () => {
    const { privateFileIds, roomNumbers } = await plantSentinels();
    const app = buildApp(
      loadEnv({ DATABASE_URL: t.url, UPLOADS_DIR: root, NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
      { db: t.db },
    );

    const endpoints: [name: string, url: string][] = [
      ['site', '/api/public/site'],
      ['roomTypes', '/api/public/room-types'],
      ['sitemap', '/api/public/sitemap'],
      ['rooms', '/api/public/rooms'],
      ['rooms', '/api/public/rooms?available=1'],
      ['rooms', '/api/public/rooms?floor=1&type=fan&min=1000&max=99999'],
      ['roomSuggestions', '/api/public/room-suggestions?limit=12'],
      ['roomSuggestions', '/api/public/room-suggestions?limit=3&exclude=101&type=fan'],
      ...roomNumbers.map((number): [string, string] => ['room', `/api/public/rooms/${number}`]),
    ];
    expect(roomNumbers).toHaveLength(50);

    const forbidden = [...Object.values(SENTINELS), ...DEMO_MARKERS, ...privateFileIds];
    for (const [name, url] of endpoints) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      for (const value of forbidden)
        expect(res.body, `${url} contains ${value}`).not.toContain(value);

      const offending = keyPaths(res.json<{ data: unknown }>().data).filter(
        (keyPath) =>
          PII_KEY_DENYLIST.test(keyPath.split('.').at(-1) ?? '') &&
          !PUBLIC_KEY_ALLOWLIST.has(`${name}:${keyPath}`),
      );
      expect(offending, url).toEqual([]);
    }
  });

  it('an OCCUPIED or RESERVED room says only its status', async () => {
    await plantSentinels();
    const app = buildApp(
      loadEnv({ DATABASE_URL: t.url, UPLOADS_DIR: root, NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
      { db: t.db },
    );
    const { rows } = await t.db.execute<{ number: string; status: string }>(sql`
      SELECT r.number, v.status::text AS status FROM room_status_view v JOIN rooms r ON r.id = v.room_id
      WHERE v.status IN ('OCCUPIED', 'RESERVED')`);
    expect(rows.length).toBeGreaterThan(0);
    for (const { number, status } of rows) {
      const res = await app.inject({ method: 'GET', url: `/api/public/rooms/${number}` });
      const { data } = res.json<{ data: Record<string, unknown> }>();
      expect(data.status).toBe(status);
      expect(Object.keys(data).sort()).toEqual(
        [
          'amenities',
          'cover',
          'depositSatang',
          'floor',
          'floorPlan',
          'gallery',
          'moveInCost',
          'number',
          'ogImage',
          'rates',
          'rentSatang',
          'sizeSqm',
          'status',
          'tags',
          'tourUrl',
          'typeCode',
          'typeDescription',
          'typeName',
        ].sort(),
      );
    }
  });
});
