import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EnvError } from '../src/config/env';
import { verifyPassword } from '../src/modules/auth/password';
import { createFilesService, type FilesService } from '../src/modules/files/service';
import { readAdminSchedule } from '../src/modules/visits/schedule.service';
import {
  parseSeedConfig,
  readSeedConfig,
  SeedConfigError,
  type SeedConfig,
} from '../src/seed/config-schema';
import { parseSeedCommand, SeedError, seedDatabase } from '../src/seed/load';
import type { StorageDriver } from '../src/storage/driver';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { useTestDb } from './db';
import { assertInvariants } from './invariants';

const t = useTestDb();

const EXAMPLE_PATH = fileURLToPath(new URL('../seed/dorm.example.json', import.meta.url));
const ALT_PATH = fileURLToPath(new URL('../seed/dorm.alt.json', import.meta.url));

// Test values only; never a real credential.
const ADMIN_ENV = {
  SEED_ADMIN_EMAIL: ' Seed.Admin@Example.Test ',
  SEED_ADMIN_PASSWORD: 'test-only-admin-password',
};

let root: string;
let storage: StorageDriver;
let files: FilesService;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-seed-test-'));
  storage = createLocalStorageDriver(root);
  files = createFilesService({ db: t.db, storage });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const deps = () => ({ db: t.db, files });

/** Drawing and storing sample pictures takes 0.2–0.6 s each (AVIF encoding). */
const PICTURES_TIMEOUT = 60_000;

/** The config file as plain JSON, so expectations do not go through the code under test. */
interface RawConfig {
  floors: { number: number; label?: string; ranges: { from: number; to: number }[] }[];
  roomTypes: { code: string; photos?: unknown[] }[];
}

async function rawConfig(file: string): Promise<RawConfig> {
  return JSON.parse(await readFile(file, 'utf8')) as RawConfig;
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await t.db.execute(query)).rows as T[];
}

async function roomNumbersByFloor(): Promise<Map<number, string[]>> {
  const result = await rows<{ floor: number; numbers: string[] }>(sql`
    SELECT f.number AS floor, array_agg(r.number ORDER BY r.sort_order) AS numbers
    FROM rooms r JOIN floors f ON f.id = r.floor_id
    GROUP BY f.number ORDER BY f.number`);
  return new Map(result.map(({ floor, numbers }) => [floor, numbers]));
}

async function statusCounts(): Promise<Record<string, number>> {
  const result = await rows<{ status: string; count: number }>(sql`
    SELECT status::text AS status, count(*)::int AS count FROM room_status_view GROUP BY status`);
  return Object.fromEntries(result.map(({ status, count }) => [status, count]));
}

/** Row count of every table of the public schema. */
async function tableCounts(): Promise<Record<string, number>> {
  const tables = await rows<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const counts: Record<string, number> = {};
  for (const { tablename } of tables) {
    const [row] = await rows<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM ${sql.identifier(tablename)}`,
    );
    counts[tablename] = row?.count ?? -1;
  }
  return counts;
}

async function storedObjects(): Promise<string[]> {
  return storage
    .list('room_photo')
    .then(async (photos) => [...photos, ...(await storage.list('dorm_image'))]);
}

describe('seed with the example config (5 floors × 10 rooms) and demo activity', () => {
  it('creates the floors and rooms of the config, every room status, the profile and no admin', async () => {
    const raw = await rawConfig(EXAMPLE_PATH);
    const config = await readSeedConfig(EXAMPLE_PATH);
    const summary = await seedDatabase(deps(), config, { demoActivity: true, photos: false });

    // Floors and rooms exactly as configured: `{floor}{nn}` over each range.
    const expected = new Map(
      raw.floors.map((floor) => [
        floor.number,
        floor.ranges.flatMap(({ from, to }) =>
          Array.from(
            { length: to - from + 1 },
            (_, i) => `${floor.number}${String(from + i).padStart(2, '0')}`,
          ),
        ),
      ]),
    );
    expect(await roomNumbersByFloor()).toEqual(expected);
    expect(summary).toMatchObject({ seeded: true, floors: 5, rooms: 50, admin: 'skipped' });
    const labels = await rows<{ label: string }>(sql`SELECT label FROM floors ORDER BY number`);
    expect(labels.map(({ label }) => label)).toEqual(['ชั้น 1', 'ชั้น 2', 'ชั้น 3', 'ชั้น 4', 'ชั้น 5']);

    // Every status at least once, read through the view (AC-26, QA-P1-PUB-01).
    const statuses = await statusCounts();
    for (const status of ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE']) {
      expect(statuses[status], status).toBeGreaterThanOrEqual(1);
    }
    expect(Object.values(statuses).reduce((a, b) => a + b, 0)).toBe(50);
    await assertInvariants(t.db);

    // Profile and settings from the config.
    const [profile] = await rows<Record<string, unknown>>(sql`
      SELECT dorm_name, contact_phone, line_id, water_rate_satang, electric_rate_satang, hold_hours
      FROM settings WHERE id = 1`);
    expect(profile).toEqual({
      dorm_name: 'หอพักตัวอย่างฟ้าใส',
      contact_phone: '020000000',
      line_id: '@example-dorm',
      water_rate_satang: 1800,
      electric_rate_satang: 800,
      hold_hours: 48,
    });

    // No admin unless the environment asks for one.
    const users = await rows<{ role: string; has_password: boolean }>(
      sql`SELECT role::text AS role, password_hash IS NOT NULL AS has_password FROM users`,
    );
    expect(users.some(({ role }) => role === 'ADMIN')).toBe(false);
  });

  it('uses only made-up contacts for demo bookings and residents, who cannot log in', async () => {
    await seedDatabase(deps(), await readSeedConfig(EXAMPLE_PATH), {
      demoActivity: true,
      photos: false,
    });

    const bookings = await rows<{
      contact_name: string;
      contact_email: string;
      contact_phone: string;
      status: string;
      source: string;
      verified: boolean;
    }>(sql`
      SELECT contact_name, contact_email, contact_phone, status::text AS status,
             source::text AS source, consent_at IS NOT NULL AND email_verified_at IS NOT NULL AS verified
      FROM bookings`);
    expect(new Set(bookings.map(({ status }) => status))).toEqual(new Set(['PENDING', 'APPROVED']));
    for (const booking of bookings) {
      expect(booking.contact_name).toMatch(/^ผู้ทดสอบ \d+$/);
      expect(booking.contact_email).toMatch(/^demo\d+@example\.invalid$/);
      expect(booking.contact_phone).toMatch(/^0800000\d{3}$/);
      expect(booking).toMatchObject({ source: 'WEB', verified: true });
    }

    const residents = await rows<{
      full_name: string;
      email: string;
      phone: string;
      role: string;
      password_hash: string | null;
    }>(sql`
      SELECT u.full_name, u.email, u.phone, u.role::text AS role, u.password_hash
      FROM users u JOIN tenancies t ON t.user_id = u.id AND t.status = 'ACTIVE'`);
    expect(residents.length).toBeGreaterThanOrEqual(1);
    for (const resident of residents) {
      expect(resident.full_name).toMatch(/^ผู้ทดสอบ \d+$/);
      expect(resident.email).toMatch(/^demo\d+@example\.invalid$/);
      expect(resident.phone).toMatch(/^0800000\d{3}$/);
      expect(resident).toMatchObject({ role: 'RESIDENT', password_hash: null });
    }

    // Contacts are unique across bookings and residents.
    const emails = [...bookings.map((b) => b.contact_email), ...residents.map((r) => r.email)];
    expect(new Set(emails).size).toBe(emails.length);
  });

  it(
    'stores sample pictures and leaves some rooms without any, so every cover fallback shows',
    { timeout: PICTURES_TIMEOUT },
    async () => {
      const summary = await seedDatabase(deps(), await readSeedConfig(EXAMPLE_PATH));
      // logo + 1 hero + 5 room-type photos + 1 floor plan + 4 room photos
      expect(summary.pictures).toBe(12);

      // Every stored picture has all its variants on disk.
      const fileRows = await rows<{ storage_key: string; variants: string[]; kind: string }>(
        sql`SELECT storage_key, variants, kind::text AS kind FROM files`,
      );
      expect(fileRows.length).toBeGreaterThan(0);
      const objects = new Set(await storedObjects());
      for (const file of fileRows) {
        expect(['ROOM_PHOTO', 'DORM_IMAGE']).toContain(file.kind);
        expect(file.variants).toContain('og.jpg');
        for (const variant of file.variants) {
          expect(objects.has(`${file.storage_key}/${variant}`)).toBe(true);
        }
      }

      const coverage = await rows<{ number: string; own: number; type: number }>(sql`
      SELECT r.number,
             (SELECT count(*)::int FROM photos p WHERE p.room_id = r.id) AS own,
             (SELECT count(*)::int FROM photos p WHERE p.room_type_id = r.room_type_id) AS type
      FROM rooms r`);
      expect(coverage.some(({ own }) => own > 0)).toBe(true); // own photos
      expect(coverage.some(({ own, type }) => own === 0 && type > 0)).toBe(true); // type photos
      expect(coverage.some(({ own, type }) => own === 0 && type === 0)).toBe(true); // placeholder

      const [hero] = await rows<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM dorm_images`,
      );
      expect(hero?.count).toBe(1);
      const [plan] = await rows<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM room_types WHERE floor_plan_file_id IS NOT NULL`,
      );
      expect(plan?.count).toBe(1);
      const [logo] = await rows<{ kind: string }>(
        sql`SELECT f.kind::text AS kind FROM settings s JOIN files f ON f.id = s.logo_file_id`,
      );
      expect(logo?.kind).toBe('DORM_IMAGE');
    },
  );
});

describe('seed with the alt config (3 floors of 7/12/5 rooms, A101 numbering)', () => {
  it(
    'creates exactly the floors and room numbers of the alt config',
    { timeout: PICTURES_TIMEOUT },
    async () => {
      const raw = await rawConfig(ALT_PATH);
      const summary = await seedDatabase(deps(), await readSeedConfig(ALT_PATH), {
        demoActivity: true,
      });

      const range = (floor: number, count: number) =>
        Array.from({ length: count }, (_, i) => `A${floor}${String(i + 1).padStart(2, '0')}`);
      expect(await roomNumbersByFloor()).toEqual(
        new Map([
          [1, range(1, 7)],
          [2, range(2, 12)],
          [3, range(3, 5)],
        ]),
      );
      expect(summary).toMatchObject({ seeded: true, floors: raw.floors.length, rooms: 24 });

      const types = await rows<{ code: string }>(
        sql`SELECT code FROM room_types ORDER BY sort_order`,
      );
      expect(types.map(({ code }) => code)).toEqual(raw.roomTypes.map(({ code }) => code));

      const [rates] = await rows<{ water: number; electric: number }>(
        sql`SELECT water_rate_satang AS water, electric_rate_satang AS electric FROM settings`,
      );
      expect(rates).toEqual({ water: 2000, electric: 750 });

      const statuses = await statusCounts();
      for (const status of ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE']) {
        expect(statuses[status], status).toBeGreaterThanOrEqual(1);
      }
      await assertInvariants(t.db);
    },
  );
});

describe('admin account from SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD', () => {
  async function seedWithEnv(env: Record<string, string | undefined>) {
    const command = parseSeedCommand(['--config', ALT_PATH], env);
    return seedDatabase(deps(), await readSeedConfig(command.configPath), {
      ...command,
      photos: false,
    });
  }

  async function admins() {
    return rows<{ email: string; password_hash: string; must_change_password: boolean }>(
      sql`SELECT email, password_hash, must_change_password FROM users WHERE role = 'ADMIN'`,
    );
  }

  it('creates no admin when neither variable is set', async () => {
    const summary = await seedWithEnv({});
    expect(summary.admin).toBe('skipped');
    expect(await admins()).toEqual([]);
  });

  it('creates one active admin with a normalized email and an argon2id hash when both are set', async () => {
    const summary = await seedWithEnv(ADMIN_ENV);
    expect(summary.admin).toBe('created');

    const [admin, ...others] = await admins();
    expect(others).toEqual([]);
    expect(admin?.email).toBe('seed.admin@example.test');
    expect(admin?.must_change_password).toBe(false);
    expect(admin?.password_hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(admin?.password_hash ?? null, ADMIN_ENV.SEED_ADMIN_PASSWORD)).toBe(
      true,
    );
  });

  it('leaves an existing account with that email untouched on a later run', async () => {
    await seedWithEnv(ADMIN_ENV);
    const [before] = await admins();

    const command = parseSeedCommand(['--config', ALT_PATH, '--if-empty'], {
      ...ADMIN_ENV,
      SEED_ADMIN_PASSWORD: 'another-test-only-password',
    });
    const summary = await seedDatabase(deps(), await readSeedConfig(ALT_PATH), {
      ...command,
      photos: false,
    });
    expect(summary).toMatchObject({ seeded: false, admin: 'exists' });
    expect(await admins()).toEqual([before]);
  });

  it.each([
    ['only the email', { SEED_ADMIN_EMAIL: ADMIN_ENV.SEED_ADMIN_EMAIL }, 'SEED_ADMIN_PASSWORD'],
    [
      'only the password',
      { SEED_ADMIN_PASSWORD: ADMIN_ENV.SEED_ADMIN_PASSWORD },
      'SEED_ADMIN_EMAIL',
    ],
    [
      'a short password',
      { ...ADMIN_ENV, SEED_ADMIN_PASSWORD: 'short-pass1' },
      'SEED_ADMIN_PASSWORD',
    ],
    ['a malformed email', { ...ADMIN_ENV, SEED_ADMIN_EMAIL: 'not-an-email' }, 'SEED_ADMIN_EMAIL'],
  ])('refuses %s, naming the variable but never its value', (_case, env, variable) => {
    let caught: unknown;
    try {
      parseSeedCommand(['--config', ALT_PATH], env);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EnvError);
    const error = caught as EnvError;
    expect(error.variables).toEqual([variable]);
    for (const value of Object.values(env)) expect(error.message).not.toContain(value.trim());
  });
});

describe('admin account in production', () => {
  it.each([
    ['both variables', ADMIN_ENV, ['SEED_ADMIN_EMAIL', 'SEED_ADMIN_PASSWORD']],
    ['only the email', { SEED_ADMIN_EMAIL: 'admin@example.test' }, ['SEED_ADMIN_EMAIL']],
    ['a short password', { SEED_ADMIN_PASSWORD: 'short-pass1' }, ['SEED_ADMIN_PASSWORD']],
  ])('is refused by the seed: %s', (_case, env: Record<string, string>, variables) => {
    let caught: unknown;
    try {
      parseSeedCommand(['--config', ALT_PATH], { ...env, NODE_ENV: 'production' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EnvError);
    const error = caught as EnvError;
    expect(error.variables).toEqual(variables);
    expect(error.message).toContain('production');
    for (const value of Object.values(env)) expect(error.message).not.toContain(value.trim());
  });

  it('does not stop a production seed without SEED_ADMIN_*', () => {
    const env = { NODE_ENV: 'production', SEED_ADMIN_EMAIL: '', SEED_ADMIN_PASSWORD: '' };
    expect(parseSeedCommand(['--config', ALT_PATH], env)).not.toHaveProperty('admin');
  });
});

describe('seed command line', () => {
  it('reads --config, --if-empty and --demo-activity, or SEED_CONFIG and SEED_DEMO', () => {
    expect(parseSeedCommand(['--config', 'a.json', '--if-empty', '--demo-activity'], {})).toEqual({
      configPath: path.resolve('a.json'),
      ifEmpty: true,
      demoActivity: true,
    });
    expect(parseSeedCommand([], { SEED_CONFIG: 'b.json', SEED_DEMO: 'true' })).toEqual({
      configPath: path.resolve('b.json'),
      ifEmpty: false,
      demoActivity: true,
    });
  });

  it('accepts the `--` that `pnpm db:seed -- --config …` passes through', () => {
    expect(parseSeedCommand(['--', '--config', 'a.json', '--if-empty'], {})).toEqual({
      configPath: path.resolve('a.json'),
      ifEmpty: true,
      demoActivity: false,
    });
  });

  it('needs a config and refuses unknown options', () => {
    expect(() => parseSeedCommand([], {})).toThrow(SeedError);
    expect(() => parseSeedCommand(['--config', 'a.json', '--wipe'], {})).toThrow(SeedError);
    expect(() => parseSeedCommand(['--config', 'a.json', 'extra'], {})).toThrow(SeedError);
  });
});

describe('a config file that is not JSON', () => {
  it.each([
    ['sentinel-secret: not json', 'not valid JSON'],
    ['{"a": 1,}', 'not valid JSON (at position 8)'],
    ['at position 0812345678', 'not valid JSON'],
  ])('is refused without quoting it: %s', async (text, message) => {
    const file = path.join(root, 'broken.json');
    await writeFile(file, text);
    const error = await readSeedConfig(file).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedConfigError);
    expect((error as SeedConfigError).message).toSatisfy((text: string) => text.endsWith(message));
    expect((error as SeedConfigError).message).not.toMatch(/sentinel|0812345678/);
  });
});

describe('bad seed arguments', () => {
  const messageOf = (argv: string[]) => {
    try {
      parseSeedCommand(argv, {});
    } catch (error) {
      expect(error).toBeInstanceOf(SeedError);
      return (error as SeedError).message.split('\n')[0];
    }
    throw new Error('expected the arguments to be refused');
  };

  it.each([
    [['--config', 'a.json', '--admin-password=sentinel-arg'], 'Unknown option (not shown).'],
    [['--wipe', 'sentinel-arg'], 'Unknown option (not shown).'],
    [['--if-empty=sentinel-arg'], 'Option --if-empty takes no value.'],
    [['--config'], 'Option --config needs a value.'],
    [['--config', '--if-empty'], 'Option --config needs a value.'],
    [['--config', 'a.json', 'sentinel-arg'], 'Unexpected argument (not shown).'],
    [['--sentinel arg'], 'Unknown option (not shown).'],
    [['--Sentinelword'], 'Unknown option (not shown).'],
    [['--config', 'a.json', '-s'], 'Unknown option (not shown).'],
  ])('%j names known flags only', (argv, message) => {
    expect(messageOf(argv)).toBe(message);
  });
});

describe('running the seed again', () => {
  it(
    'with --if-empty changes no row and stores no file; without it refuses',
    { timeout: PICTURES_TIMEOUT },
    async () => {
      const config = await readSeedConfig(ALT_PATH);
      await seedDatabase(deps(), config, { demoActivity: true });
      const before = await tableCounts();
      const objectsBefore = await storedObjects();

      const summary = await seedDatabase(deps(), config, { ifEmpty: true, demoActivity: true });
      expect(summary.seeded).toBe(false);
      expect(await tableCounts()).toEqual(before);
      expect(await storedObjects()).toEqual(objectsBefore);

      await expect(seedDatabase(deps(), config, { demoActivity: true })).rejects.toThrow(SeedError);
      expect(await tableCounts()).toEqual(before);
      await assertInvariants(t.db);
    },
  );

  it(
    'writes nothing and removes stored pictures when it fails part way',
    { timeout: PICTURES_TIMEOUT },
    async () => {
      let uploads = 0;
      const failing: FilesService = {
        ...files,
        upload: async (request, db) => {
          uploads += 1;
          if (uploads === 3) throw new Error('simulated failure');
          return files.upload(request, db);
        },
      };
      const before = await tableCounts();

      await expect(
        seedDatabase({ db: t.db, files: failing }, await readSeedConfig(ALT_PATH), {
          demoActivity: true,
        }),
      ).rejects.toThrow('simulated failure');

      expect(await tableCounts()).toEqual(before);
      expect(await storedObjects()).toEqual([]);
    },
  );

  it(
    'reports why it failed even when removing a picture fails too, and removes the others',
    { timeout: PICTURES_TIMEOUT },
    async () => {
      let uploads = 0;
      let removals = 0;
      const failing: FilesService = {
        ...files,
        upload: async (request, db) => {
          uploads += 1;
          if (uploads === 3) throw new Error('simulated failure');
          return files.upload(request, db);
        },
        deleteStored: async (file) => {
          removals += 1;
          if (removals === 1) throw new Error('cleanup failure');
          // Slower than the failure, so an early exit would leave these behind.
          await new Promise((resolve) => setTimeout(resolve, 50));
          await files.deleteStored(file);
        },
      };
      await expect(
        seedDatabase({ db: t.db, files: failing }, await readSeedConfig(ALT_PATH)),
      ).rejects.toThrow('simulated failure');

      expect(removals).toBe(2);
      // Only the first picture, whose removal failed, is left.
      const left = await storedObjects();
      expect(new Set(left.map((key) => key.split('/')[2])).size).toBe(1);
    },
  );
});

describe('seed config validation', () => {
  async function exampleJson(): Promise<Record<string, unknown> & SeedConfigInputLike> {
    return JSON.parse(await readFile(EXAMPLE_PATH, 'utf8')) as Record<string, unknown> &
      SeedConfigInputLike;
  }

  interface SeedConfigInputLike {
    floors: {
      number: number;
      ranges: { from: number; to: number; roomType: string; prefix?: string }[];
    }[];
    tags: string[];
    roomTypes: { rentBaht: number; amenities: string[] }[];
    amenities: { icon: string }[];
    rooms: Record<string, { tags?: string[] }>;
  }

  function issuesOf(input: unknown): string[] {
    try {
      parseSeedConfig(input);
    } catch (error) {
      if (error instanceof SeedConfigError) return error.issues.map((issue) => issue.path);
      throw error;
    }
    throw new Error('expected the config to be refused');
  }

  it('accepts both shipped configs', async () => {
    const example: SeedConfig = parseSeedConfig(await exampleJson());
    expect(example.floors).toHaveLength(5);
    expect(parseSeedConfig(JSON.parse(await readFile(ALT_PATH, 'utf8')))).toBeTruthy();
  });

  it('loads a schedule of viewings, and leaves the defaults without one', async () => {
    const schedule = async () => {
      const { visitsEnabled, slotMinutes, capacityPerSlot, horizonDays, hours, closures } =
        await readAdminSchedule(t.db);
      return { visitsEnabled, slotMinutes, capacityPerSlot, horizonDays, hours, closures };
    };
    // An older file has no such field.
    const old: Record<string, unknown> = JSON.parse(await readFile(ALT_PATH, 'utf8'));
    expect(old).not.toHaveProperty('visitSchedule');
    await seedDatabase(deps(), parseSeedConfig(old), { photos: false });
    const defaults = { slotMinutes: 30, capacityPerSlot: 2, horizonDays: 14 };
    expect(await schedule()).toEqual({
      visitsEnabled: false,
      ...defaults,
      hours: [],
      closures: [],
    });
    await t.db.execute(sql`TRUNCATE floors, rooms, room_types, amenities, room_tags CASCADE`);
    const visitSchedule = {
      capacityPerSlot: 3,
      hours: [
        { days: [6, 0], from: '09:00', to: '12:00' },
        { days: [6], from: '13:00', to: '15:00' },
      ],
      closures: [{ date: '2030-01-01', note: 'ปีใหม่' }],
    };
    await seedDatabase(deps(), parseSeedConfig({ ...old, visitSchedule }), { photos: false });
    expect(await schedule()).toEqual({
      visitsEnabled: true,
      ...defaults,
      capacityPerSlot: 3,
      hours: [
        { weekday: 0, startTime: '09:00', endTime: '12:00' },
        { weekday: 6, startTime: '09:00', endTime: '12:00' },
        { weekday: 6, startTime: '13:00', endTime: '15:00' },
      ],
      closures: [{ date: '2030-01-01', note: 'ปีใหม่' }],
    });
  });

  it('refuses a schedule of viewings that the back office would refuse', async () => {
    const issues = async (visitSchedule: object) =>
      issuesOf({ ...(await exampleJson()), visitSchedule });
    const range = { days: [1], from: '10:00', to: '12:00' };
    expect(await issues({ hours: [range, { ...range, from: '11:00' }] })).toContain(
      'visitSchedule.hours',
    );
    expect(await issues({ slotMinutes: 150, hours: [range] })).toContain('visitSchedule.hours');
    expect(await issues({ hours: [], capacityPerSlot: 21 })).toContain(
      'visitSchedule.capacityPerSlot',
    );
  });

  it('refuses a range of an unknown room type', async () => {
    const json = await exampleJson();
    json.floors[0]!.ranges[0]!.roomType = 'penthouse';
    expect(issuesOf(json)).toContain('floors.0.ranges.0.roomType');
  });

  it('refuses room numbers that repeat across ranges', async () => {
    const json = await exampleJson();
    json.floors[1]!.ranges[1]!.from = 5; // 205 is already made by the first range
    expect(issuesOf(json)).toContain('floors');
  });

  it('refuses room numbers that differ only in letter case (AC-18)', async () => {
    const json = await exampleJson();
    const [range] = json.floors[0]!.ranges;
    json.floors[0]!.ranges = [
      { ...range!, from: 1, to: 1, prefix: 'A' },
      { ...range!, from: 1, to: 1, prefix: 'a' },
    ];
    json.rooms = {};
    expect(issuesOf(json)).toContain('floors');
  });

  it('still treats tags that differ only in letter case as two tags', async () => {
    const json = await exampleJson();
    json.tags.push('Pet', 'pet');
    expect(parseSeedConfig(json).tags).toEqual(expect.arrayContaining(['Pet', 'pet']));
  });

  it('refuses an icon outside the allowlist, an unknown tag and a rent with satang', async () => {
    const json = await exampleJson();
    json.amenities[0]!.icon = 'Bomb';
    json.rooms['305'] = { tags: ['ไม่มีในรายการ'] };
    json.roomTypes[0]!.rentBaht = 3000.5;
    const issues = issuesOf(json);
    expect(issues).toContain('amenities.0.icon');
    expect(issues).toContain('rooms.305.tags.0');
    expect(issues).toContain('roomTypes.0.rentBaht');
  });

  it('refuses extras for a room the floors do not make', async () => {
    const json = await exampleJson();
    json.rooms['999'] = { tags: ['ห้องมุม'] };
    expect(issuesOf(json)).toContain('rooms.999');
  });
});
