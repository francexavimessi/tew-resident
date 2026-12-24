import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, beforeEach, expect, it } from 'vitest';

import {
  blocklistEntries,
  bookerSessions,
  bookings,
  emailVerifications,
  jobHeartbeats,
  manageTokens,
  notificationDeliveries,
  notifications,
  passwordTokens,
  rateEvents,
  roomTagAssignments,
  roomAmenities,
  sessions,
  settings,
  visitClosures,
  visitHours,
  visitRooms,
  visits,
} from '../src/db/schema';
import { recordAudit } from '../src/modules/audit/log';
import { createFilesService } from '../src/modules/files/service';
import { readSeedConfig } from '../src/seed/config-schema';
import { seedDatabase } from '../src/seed/load';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { useTestDb } from './db';
import {
  createAdmin,
  createAmenity,
  createBooking,
  createFile,
  createFloor,
  createOutboxEvent,
  createRoom,
  createRoomTag,
  createTenancy,
  createVisit,
} from './factories';
import { assertInvariants } from './invariants';

/** scripts/reset-to-empty.sql, which scripts/reset-to-empty.sh runs before the site opens (T34). */
const t = useTestDb();
const SQL = readFileSync(new URL('../../../scripts/reset-to-empty.sql', import.meta.url), 'utf8');
const KEPT = ['settings', 'visit_hours', 'visit_closures', 'files', 'job_heartbeats'];

let uploads: string;
beforeEach(async () => {
  uploads = await mkdtemp(path.join(tmpdir(), 'tew-reset-test-'));
});
afterEach(async () => {
  await t.pool.query('DROP TABLE IF EXISTS bills_of_later');
  await rm(uploads, { recursive: true, force: true });
});

/** As psql does: a connection of its own, which ends after the last line. */
async function run(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: t.url });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

async function counts(): Promise<Record<string, number>> {
  const { rows } = await t.pool.query<{ table: string }>(
    `SELECT tablename AS table FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`,
  );
  const result: Record<string, number> = {};
  for (const { table } of rows) {
    const { rows: found } = await t.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${pg.escapeIdentifier(table)}`,
    );
    result[table] = found[0]!.n;
  }
  return result;
}
const seed = async () => {
  const config = await readSeedConfig(
    fileURLToPath(new URL('../seed/dorm.alt.json', import.meta.url)),
  );
  const files = createFilesService({ db: t.db, storage: createLocalStorageDriver(uploads) });
  await seedDatabase({ db: t.db, files }, config, { demoActivity: true });
};

/** The demo dorm, and at least one row in every table. */
async function fillEverything(): Promise<void> {
  await seed();
  const { db } = t;
  const hash = (letter: string) => letter.repeat(64);
  const later = sql`now() + interval '1 day'`;
  const admin = await createAdmin(db);
  const slip = await createFile(db, { kind: 'DEPOSIT_SLIP', ownerUserId: admin.id });
  const qr = await createFile(db, { kind: 'PAYMENT_QR' });
  await db.update(settings).set({ paymentQrFileId: qr.id, dormName: 'หอจริง', holdHours: 24 });

  // Not a floor of the seed.
  const floorId = (await createFloor(db, { number: 900 })).id;
  const room = await createRoom(db, { floorId });
  const other = await createRoom(db, { floorId });
  await db
    .insert(roomAmenities)
    .values({ roomId: room.id, amenityId: (await createAmenity(db)).id });
  await db
    .insert(roomTagAssignments)
    .values({ roomId: room.id, tagId: (await createRoomTag(db)).id });
  // A booking that came from a viewing: each points at the other.
  const visit = await createVisit(db, { decidedBy: admin.id });
  const booking = await createBooking(db, {
    roomId: room.id,
    visitId: visit.id,
    depositSlipFileId: slip.id,
  });
  await db.update(visits).set({ bookingId: booking.id });
  await db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
  const approved = await createBooking(db, { status: 'APPROVED', roomId: other.id });
  await createTenancy(db, { roomId: other.id, bookingId: approved.id });
  await db.insert(manageTokens).values({ tokenHash: hash('a'), bookingId: booking.id });
  await db.insert(bookerSessions).values({
    id: hash('b'),
    email: 'a@example.test',
    scope: 'ITEM',
    visitId: visit.id,
    expiresAt: later,
  });
  await db.insert(emailVerifications).values({
    purpose: 'LOOKUP',
    email: 'a@example.test',
    ipHmac: hash('c'),
    depositSlipFileId: slip.id,
  });
  await db.insert(rateEvents).values({ kind: 'LOGIN_FAIL', keyHmac: hash('d') });
  await db
    .insert(blocklistEntries)
    .values({ kind: 'EMAIL', value: 'b@example.test', reason: 'x', createdBy: admin.id });

  const event = await createOutboxEvent(db, { actorUserId: admin.id });
  await db.insert(notificationDeliveries).values({ eventId: event.id, channel: 'in-app' });
  await db.insert(notifications).values({
    recipientUserId: admin.id,
    eventId: event.id,
    type: 'BOOKING_CREATED',
    title: 'x',
    linkPath: '/admin',
  });
  await db.transaction((tx) =>
    recordAudit(tx, { kind: 'ADMIN', userId: admin.id }, { action: 'TEST', entity: 'room' }),
  );
  await db.insert(sessions).values({ id: hash('e'), userId: admin.id, expiresAt: later });
  await db
    .insert(passwordTokens)
    .values({ userId: admin.id, purpose: 'SET', tokenHash: hash('f'), expiresAt: later });
  await db.insert(jobHeartbeats).values({ name: 'hold-sweep' });
  await db.insert(visitHours).values({ weekday: 1, startTime: '09:00', endTime: '17:00' });
  await db.insert(visitClosures).values({ date: '2099-01-01' });
}

it('leaves the settings and the rows of files, and nothing else', { timeout: 60_000 }, async () => {
  await fillEverything();
  const before = await counts();
  const missing = Object.keys(before).filter((table) => before[table] === 0);
  expect(missing, 'tables this test has no row for').toEqual([]);
  const settingsBefore = await t.db.select().from(settings);

  await run(SQL);

  const after = await counts();
  for (const [table, count] of Object.entries(before)) {
    expect(after[table], table).toBe(KEPT.includes(table) ? count : 0);
  }
  expect(await t.db.select().from(settings)).toEqual(settingsBefore);
  await assertInvariants(t.db);

  // A second time harms nothing, and the real dorm can be loaded now.
  await run(SQL);
  await seed();
  expect((await counts()).rooms).toBe(before.rooms! - 2);
});

it('changes nothing when it stops half way, or finds a table that it does not know', async () => {
  await createTenancy(t.db);
  await createBooking(t.db);
  const before = await counts();

  const half = SQL.slice(0, SQL.indexOf('DELETE FROM rooms;'));
  expect(half).toContain('DELETE FROM bookings;');
  await run(half);
  expect(await counts()).toEqual(before);

  await t.pool.query('CREATE TABLE bills_of_later (id int)');
  await expect(run(SQL)).rejects.toThrow('does not know the tables: bills_of_later');
  await t.pool.query('DROP TABLE bills_of_later');
  expect(await counts()).toEqual(before);
  expect(await t.db.$count(bookings)).toBe(1);
});
