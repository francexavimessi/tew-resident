import { existsSync } from 'node:fs';
import { cp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { createDb } from '../src/db/client';
import {
  auditLogs,
  bookerSessions,
  dormImages,
  emailVerifications,
  files,
  manageTokens,
  notificationDeliveries,
  notifications,
  outboxEvents,
  passwordTokens,
  photos,
  rateEvents,
  roomTypes,
  sessions,
  settings,
} from '../src/db/schema';
import { findUnreferenced } from '../src/jobs/delete-files';
import { createJobs } from '../src/jobs/registry';
import { runJob } from '../src/jobs/run-job';
import { createLogger } from '../src/log';
import { createFilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { createToken } from '../src/security/tokens';
import { createDatabaseFromTemplate, dropDatabase, useTestDb, workerDatabaseName } from './db';
import {
  createAdmin,
  createBooking,
  createOutboxEvent,
  createPhoto,
  createRoomType,
  createUser,
} from './factories';
import { jpeg, pdf } from './fixtures/files';
import { ageDatabase, useJobs } from './job-client';

const t = useTestDb();
const client = useJobs(t);

const ago = (interval: string) => sql`now() - ${interval}::interval`;
const hash = () => createToken().hash;
const clean = () => client.details('housekeeping');
const ageFile = (id: string, interval: string) =>
  t.db
    .update(files)
    .set({ createdAt: ago(interval) })
    .where(eq(files.id, id));
const fileIds = async () => (await t.db.select({ id: files.id }).from(files)).map(({ id }) => id);

describe('rows whose time is over', () => {
  it('deletes ended sessions and links, and leaves those that still work', async () => {
    const user = await createUser(t.db);
    const booking = await createBooking(t.db);
    const email = 'booker@example.test';
    for (const expiresAt of [ago('1 second'), ago('-1 hour')]) {
      await t.db.insert(sessions).values({ id: hash(), userId: user.id, expiresAt });
      await t.db.insert(bookerSessions).values([
        { id: hash(), email, scope: 'EMAIL', expiresAt },
        { id: hash(), email, scope: 'ITEM', bookingId: booking.id, expiresAt },
      ]);
      await t.db
        .insert(passwordTokens)
        .values({ userId: user.id, purpose: 'SET', tokenHash: hash(), expiresAt });
    }
    // These have no end of their own: they go with the booking.
    await t.db
      .insert(manageTokens)
      .values({ tokenHash: hash(), bookingId: booking.id, revokedAt: ago('1 year') });

    expect(await clean()).toMatchObject({ sessions: 1, bookerSessions: 2, accountLinks: 1 });

    for (const table of [sessions, bookerSessions, passwordTokens]) {
      const rows = await t.db.select().from(table);
      expect(rows.length).toBeGreaterThan(0);
      for (const { expiresAt } of rows) expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    }
    expect(await t.db.$count(manageTokens)).toBe(1);
  });

  it('keeps a session that is extended at this moment', async () => {
    const user = await createUser(t.db);
    const id = hash();
    await t.db.insert(sessions).values({ id, userId: user.id, expiresAt: ago('1 second') });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let extended: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (extended = resolve));
    const extending = t.db.transaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ expiresAt: ago('-30 days') })
        .where(eq(sessions.id, id));
      extended();
      await held;
    });
    await ready;
    expect(await clean()).toMatchObject({ sessions: 0 });
    release();
    await extending;
    expect(await clean()).toMatchObject({ sessions: 0 });
  });

  it('deletes counted attempts after 30 days, in batches', async () => {
    await t.db.insert(rateEvents).values(
      Array.from({ length: 1203 }, (_, n) => ({
        kind: 'LOGIN_FAIL' as const,
        keyHmac: hash(),
        createdAt: n < 1201 ? ago('31 days') : ago('29 days'),
      })),
    );
    expect(await clean()).toMatchObject({ rateEvents: 1201 });
    expect(await t.db.$count(rateEvents)).toBe(2);
  });

  it('deletes confirmed requests after 30 days, never one that is not confirmed', async () => {
    const request = { purpose: 'BOOKING' as const, email: 'a@example.test', ipHmac: hash() };
    await t.db.insert(emailVerifications).values([
      { ...request, createdAt: ago('32 days'), consumedAt: ago('31 days') },
      { ...request, createdAt: ago('32 days'), consumedAt: ago('29 days') },
      // For the verification sweep, which looks at its link too.
      { ...request, createdAt: ago('32 days') },
    ]);
    expect(await clean()).toMatchObject({ confirmedRequests: 1 });
    expect(await t.db.$count(emailVerifications)).toBe(2);
  });

  it('deletes notifications 180 days after they were read', async () => {
    const admin = await createAdmin(t.db);
    const read = [ago('181 days'), ago('179 days'), null];
    for (const readAt of read) {
      const event = await createOutboxEvent(t.db, { createdAt: ago('10 days') });
      await t.db.insert(notifications).values({
        recipientUserId: admin.id,
        eventId: event.id,
        type: event.type,
        title: 'ทดสอบ',
        linkPath: '/admin',
        readAt,
      });
    }
    expect(await clean()).toMatchObject({ notifications: 1, outboxEvents: 0 });
    expect(await t.db.$count(notifications)).toBe(2);
  });

  it('deletes events 180 days after everything was sent, with deliveries and notifications', async () => {
    const admin = await createAdmin(t.db);
    const old = ago('181 days');
    async function event(
      processedAt: ReturnType<typeof ago> | null,
      delivery?: { status: 'SENT' | 'FAILED' | 'PENDING'; updatedAt: ReturnType<typeof ago> },
    ) {
      const { id, type } = await createOutboxEvent(t.db, { createdAt: old, processedAt });
      if (delivery) {
        await t.db.insert(notificationDeliveries).values({
          eventId: id,
          channel: 'email-admin',
          nextAttemptAt: ago('-1 day'),
          ...delivery,
        });
      }
      await t.db.insert(notifications).values({
        recipientUserId: admin.id,
        eventId: id,
        type,
        title: 'ทดสอบ',
        linkPath: '/admin',
      });
      return id;
    }
    await event(old, { status: 'SENT', updatedAt: old });
    await event(old, { status: 'FAILED', updatedAt: old });
    const kept = [
      await event(null),
      await event(ago('179 days'), { status: 'SENT', updatedAt: ago('179 days') }),
      await event(old, { status: 'PENDING', updatedAt: old }),
      await event(old, { status: 'SENT', updatedAt: ago('179 days') }),
    ];
    await t.db
      .insert(auditLogs)
      .values({ actorKind: 'SYSTEM', action: 'OLD', entity: 'booking', createdAt: ago('9 years') });

    expect(await clean()).toMatchObject({ outboxEvents: 2 });

    const ids = async (rows: Promise<{ id: number }[]>) => (await rows).map(({ id }) => id).sort();
    expect(await ids(t.db.select({ id: outboxEvents.id }).from(outboxEvents))).toEqual(kept);
    expect(await ids(t.db.select({ id: notifications.eventId }).from(notifications))).toEqual(kept);
    expect(await t.db.$count(notificationDeliveries)).toBe(3);
    expect(await t.db.$count(auditLogs)).toBe(1);
  });
});

describe('files that nothing refers to (R13)', () => {
  it('deletes a file of 25 hours with every variant, and leaves the picture that is in use', async () => {
    const orphan = await client.upload('ROOM_PHOTO', await jpeg());
    const used = await client.upload('ROOM_PHOTO', await jpeg());
    const recent = await client.upload('DEPOSIT_SLIP');
    await createPhoto(t.db, { fileId: used.id });
    await ageFile(orphan.id, '25 hours');
    await ageFile(used.id, '1 year');
    await ageFile(recent.id, '23 hours');

    expect(await clean()).toMatchObject({ files: 1, orphanUploads: 0 });

    expect((await fileIds()).sort()).toEqual([used.id, recent.id].sort());
    expect(await t.db.$count(photos)).toBe(1);
    const stored = await client.stored();
    expect(stored.filter((file) => file.startsWith(orphan.storageKey))).toEqual([]);
    expect(stored).toHaveLength(used.variants.length + 1);
  });

  it('leaves a file that is used anywhere', async () => {
    const use = {
      logo: await client.upload('DORM_IMAGE', await jpeg()),
      qr: await client.upload('PAYMENT_QR', await jpeg()),
      plan: await client.upload('ROOM_PHOTO', await jpeg()),
      hero: await client.upload('DORM_IMAGE', await jpeg()),
      booked: await client.upload('DEPOSIT_SLIP'),
      requested: await client.upload('DEPOSIT_SLIP'),
    };
    await t.db.update(settings).set({ logoFileId: use.logo.id, paymentQrFileId: use.qr.id });
    await createRoomType(t.db, { floorPlanFileId: use.plan.id });
    await t.db.insert(dormImages).values({ fileId: use.hero.id, altText: 'หน้าหอ' });
    // The booking is over, and still shows its slip.
    await createBooking(t.db, {
      status: 'REJECTED',
      rejectReason: 'ทดสอบ',
      depositSlipFileId: use.booked.id,
    });
    await t.db.insert(emailVerifications).values({
      purpose: 'BOOKING',
      email: 'a@example.test',
      ipHmac: hash(),
      depositSlipFileId: use.requested.id,
    });
    for (const id of await fileIds()) await ageFile(id, '1 year');
    const stored = await client.stored();

    expect(await clean()).toMatchObject({ files: 0, orphanUploads: 0 });
    expect(await fileIds()).toHaveLength(6);
    expect(await client.stored()).toEqual(stored);
    const [row] = await t.db.select().from(settings);
    expect(row).toMatchObject({ logoFileId: use.logo.id, paymentQrFileId: use.qr.id });
    expect(await t.db.$count(roomTypes, eq(roomTypes.floorPlanFileId, use.plan.id))).toBe(1);

    // And lets it go with the last reference.
    await t.db.update(settings).set({ logoFileId: null });
    expect(await clean()).toMatchObject({ files: 1 });
  });

  it('asks every table with a foreign key to files, also one of a later migration', async () => {
    const slip = await client.upload('DEPOSIT_SLIP');
    await ageFile(slip.id, '2 days');
    await t.pool.query(
      'CREATE TABLE later_photos (picture uuid NOT NULL REFERENCES files (id) ON DELETE CASCADE)',
    );
    try {
      await t.pool.query('INSERT INTO later_photos VALUES ($1)', [slip.id]);
      expect(await clean()).toMatchObject({ files: 0 });
      expect(await fileIds()).toEqual([slip.id]);
      await t.pool.query('DELETE FROM later_photos');
      expect(await clean()).toMatchObject({ files: 1 });
    } finally {
      await t.pool.query('DROP TABLE later_photos');
    }
  });

  it('every column that is named like a file has a foreign key, so none is forgotten', async () => {
    const { rows } = await t.pool.query<{ name: string; is_reference: boolean }>(`
      SELECT c.relname || '.' || a.attname AS name,
        EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid
          AND k.confrelid = 'files'::regclass AND k.conkey = ARRAY[a.attnum]) AS is_reference
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
        AND a.attnum > 0 AND NOT a.attisdropped
        AND (a.attname ~ '(^|_)files?(_|$)' OR a.attname ~ 'storage_key')
        AND c.relname <> 'files'
      ORDER BY 1`);
    expect(rows).toEqual(
      [
        'bookings.deposit_slip_file_id',
        'dorm_images.file_id',
        'email_verifications.deposit_slip_file_id',
        'photos.file_id',
        'room_types.floor_plan_file_id',
        'settings.logo_file_id',
        'settings.payment_qr_file_id',
      ].map((name) => ({ name, is_reference: true })),
    );
  });

  it('refuses to work without knowing what refers to files', async () => {
    const nothing = { execute: () => Promise.resolve({ rows: [] }) };
    await expect(findUnreferenced(nothing as never)).rejects.toThrow(/no table/);
  });

  it('leaves a file that is taken into use at this moment', async () => {
    const file = await client.upload('ROOM_PHOTO', await jpeg());
    await ageFile(file.id, '2 days');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let used: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (used = resolve));
    const using = t.db.transaction(async (tx) => {
      await createPhoto(tx, { fileId: file.id });
      used();
      await held;
    });
    await ready;
    expect(await clean()).toMatchObject({ files: 0 });
    release();
    await using;
    expect(await clean()).toMatchObject({ files: 0 });
    expect(await t.db.$count(photos)).toBe(1);
  });
});

describe('uploads without a row', () => {
  /** As left behind by a process that ended before it saved the row. */
  async function leftover(hours: number, kind: 'ROOM_PHOTO' | 'DEPOSIT_SLIP' = 'DEPOSIT_SLIP') {
    const file = await client.upload(kind, kind === 'ROOM_PHOTO' ? await jpeg() : undefined);
    await t.db.delete(files).where(eq(files.id, file.id));
    await client.ageStored(file, hours);
    return file;
  }
  /** Uploads in use, so that the folder is plainly the one of this database. */
  async function inUse(count: number) {
    for (let n = 0; n < count; n += 1) {
      const file = await client.upload('DEPOSIT_SLIP');
      await createBooking(t.db, { depositSlipFileId: file.id });
      await client.ageStored(file, 100);
    }
  }

  it('deletes one of 25 hours with every variant, not one that was just stored', async () => {
    await ageDatabase(t, 30);
    await inUse(2);
    const old = await leftover(25, 'ROOM_PHOTO');
    const uploading = await leftover(0, 'ROOM_PHOTO');
    // One variant is still being written: the upload is as old as its last write.
    const slow = await leftover(25);
    await writeFile(path.join(client.uploads, slow.storageKey, '.tmp-1'), 'x');

    expect(await clean()).toMatchObject({ orphanUploads: 1 });

    expect(existsSync(path.join(client.uploads, old.storageKey))).toBe(false);
    for (const { storageKey } of [uploading, slow]) {
      expect(existsSync(path.join(client.uploads, storageKey))).toBe(true);
    }
    expect(await fileIds()).toHaveLength(2);
  });

  it('touches nothing that the upload pipeline did not store', async () => {
    await ageDatabase(t, 30);
    await inUse(2);
    const others = ['cache/placeholder/abc/w480.webp', 'room_photo/notes.txt', 'mine/photo.jpg'];
    const time = new Date(Date.now() - 100 * 3_600_000);
    for (const name of others) {
      const file = path.join(client.uploads, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, 'x');
      await utimes(file, time, time);
    }
    expect(await clean()).toMatchObject({ orphanUploads: 0 });
    expect(await client.stored()).toEqual(expect.arrayContaining(others));
  });

  describe('a folder that may belong to another database', () => {
    const other = () => `${workerDatabaseName()}_other`;
    afterEach(() => dropDatabase(other()));
    /** Housekeeping of another, new database on the same folder. */
    async function withOtherDatabase<Result>(
      run: (jobs: {
        clean: () => Promise<unknown>;
        db: ReturnType<typeof createDb>['db'];
      }) => Promise<Result>,
    ): Promise<Result> {
      await dropDatabase(other());
      const connection = createDb(await createDatabaseFromTemplate(other()), { max: 4 });
      const { db } = connection;
      const log = createLogger({ level: 'silent' });
      try {
        const job = createJobs({
          db,
          storage: client.storage,
          dispatcher: client.notifications,
          log,
        }).find(({ name }) => name === 'housekeeping');
        if (!job || 'dispatcher' in job) throw new Error('no housekeeping');
        return await run({
          db,
          clean: async () => {
            const { signal } = new AbortController();
            const result = await runJob(db, job, { signal, log, record: true });
            return result.status === 'done' ? result.outcome.details : result.status;
          },
        });
      } finally {
        await connection.close();
      }
    }

    it('a new, empty database deletes no picture, however old, and says so', async () => {
      await inUse(3);
      const before = await client.stored();
      await withOtherDatabase(async ({ clean: cleanOther }) => {
        expect(await cleanOther()).toMatchObject({ files: 0, orphanUploads: 0 });
      });
      expect(await client.stored()).toEqual(before);
    });

    it('nor when the new database has pictures of its own and time has passed', async () => {
      await ageDatabase(t, 30);
      await inUse(6);
      await clean();
      await withOtherDatabase(async ({ clean: cleanOther, db }) => {
        const own = createFilesService({ db, storage: client.storage });
        for (let n = 0; n < 6; n += 1) {
          const file = await own.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
          await createPhoto(db, { fileId: file.id });
          await client.ageStored(file, 90);
        }
        // Older than every picture, so only the mark of the first database tells.
        await db.update(settings).set({ createdAt: ago('300 days') });
        const before = await client.stored();
        expect(await cleanOther()).toMatchObject({ orphanUploads: 0 });
        // And back again: the pictures of the second are safe from the first.
        expect(await clean()).toMatchObject({ orphanUploads: 0 });
        expect(await client.stored()).toEqual(before);
      });
      expect(client.logs()).toContain('another-database');
    });

    it('nor the pictures of a database that never ran a job: it left its mark with the first', async () => {
      await ageDatabase(t, 30);
      await inUse(6);
      await withOtherDatabase(async ({ db }) => {
        const own = createFilesService({ db, storage: client.storage });
        for (let n = 0; n < 2; n += 1) {
          await client.ageStored(await own.upload({ kind: 'DEPOSIT_SLIP', data: pdf() }), 50);
        }
        const before = await client.stored();
        expect(await clean()).toMatchObject({ orphanUploads: 0 });
        expect(await client.stored()).toEqual(before);
      });
      expect(client.logs()).toContain('another-database');
    });

    it('stores nothing when the mark cannot be written, and leaves it again once it is gone', async () => {
      const storage = {
        ...client.storage,
        put: (key: string, data: Uint8Array) =>
          key.startsWith('databases/')
            ? Promise.reject(new Error('disk full'))
            : client.storage.put(key, data),
      };
      const uploading = createFilesService({ db: t.db, storage });
      await expect(uploading.upload({ kind: 'DEPOSIT_SLIP', data: pdf() })).rejects.toThrow(
        'disk full',
      );
      expect(await client.stored()).toEqual([]);
      expect(await fileIds()).toEqual([]);

      await client.upload('DEPOSIT_SLIP');
      const marks = await client.storage.list('databases');
      expect(marks).toHaveLength(1);
      await rm(path.join(client.uploads, 'databases'), { recursive: true });
      await client.upload('DEPOSIT_SLIP');
      expect(await client.storage.list('databases')).toEqual(marks);
    });

    it('nor does a restored copy of the database, which does not know the latest uploads', async () => {
      await ageDatabase(t, 30);
      await inUse(6);
      await clean();
      const { rows } = await t.pool.query<{ created: string }>(
        'SELECT created_at::text AS created FROM settings',
      );
      await withOtherDatabase(async ({ clean: cleanOther, db }) => {
        await db.update(settings).set({ createdAt: sql`${rows[0]?.created}::timestamptz` });
        await db.insert(files).values((await t.db.select().from(files)).slice(0, 5));
        const before = await client.stored();
        expect(await cleanOther()).toMatchObject({ files: 0, orphanUploads: 0 });
        expect(await client.stored()).toEqual(before);
      });
    });

    it('keeps everything while many uploads have no row, and logs the reason without names', async () => {
      await ageDatabase(t, 30);
      await inUse(2);
      for (let n = 0; n < 3; n += 1) await leftover(50);
      const before = await client.stored();
      expect(await clean()).toMatchObject({ orphanUploads: 0 });
      expect(await client.stored()).toEqual(before);
      expect(client.logs()).toMatch(/"reason":"too-many","count":3/);
      expect(client.logs()).not.toContain('deposit_slip/');
    });

    it('works again once the folder is given to this database by removing the marks', async () => {
      await ageDatabase(t, 30);
      await inUse(2);
      await leftover(50);
      await withOtherDatabase(({ clean: cleanOther }) => cleanOther());
      expect(await clean()).toMatchObject({ orphanUploads: 0 });
      await rm(path.join(client.uploads, 'databases'), { recursive: true });
      expect(await clean()).toMatchObject({ orphanUploads: 1 });
    });

    it('a copied folder keeps the marks', async () => {
      await clean();
      const copy = `${client.uploads}-copy`;
      try {
        await cp(client.uploads, copy, { recursive: true });
        expect(await createLocalStorageDriver(copy).list('databases')).toHaveLength(1);
      } finally {
        await rm(copy, { recursive: true, force: true });
      }
    });
  });
});

describe('housekeeping as a whole', () => {
  it('one part that fails does not keep the others from running, and the run counts as failed', async () => {
    const user = await createUser(t.db);
    await t.db.insert(sessions).values({ id: hash(), userId: user.id, expiresAt: ago('1 minute') });
    const file = await client.upload('DEPOSIT_SLIP');
    await ageFile(file.id, '2 days');
    await t.pool.query('ALTER TABLE rate_events RENAME TO rate_events_away');
    try {
      await expect(client.run('housekeeping')).rejects.toThrow();
    } finally {
      await t.pool.query('ALTER TABLE rate_events_away RENAME TO rate_events');
    }
    expect(await t.db.$count(sessions)).toBe(0);
    expect(await fileIds()).toEqual([]);
    expect(await clean()).toMatchObject({ files: 0 });
  });

  it('asked to stop, it ends after the current step and is due again', async () => {
    const stopped = AbortSignal.abort();
    const run = await client.run('housekeeping', { signal: stopped, ifDue: true });
    expect(run).toMatchObject({ status: 'interrupted', outcome: { details: {} } });
    expect((await client.run('housekeeping', { ifDue: true })).status).toBe('done');
    expect((await client.run('housekeeping', { ifDue: true })).status).toBe('not-due');
  });
});
