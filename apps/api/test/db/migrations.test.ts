import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';

import { findPgError } from '../../src/db/errors';
import {
  migrateDatabase,
  MIGRATION_EXIT_CODES,
  MIGRATION_QUERY_TIMEOUT_MS,
  MIGRATION_STATEMENT_TIMEOUT_MS,
  migrationExitCode,
  migrationFailureMessage,
  MIGRATIONS_FOLDER,
} from '../../src/db/migrate';
import { createEmptyDatabase, dropDatabase, workerDatabaseName } from '../db';
import { startPostgresRelay } from '../relay';

/** Every CHECK and named primary key of migration 0000 (foreign keys use Drizzle's names). */
const CHECKS_AND_KEYS = [
  'users_phone_ck',
  'files_size_bytes_ck',
  'files_sha256_ck',
  'files_dimensions_ck',
  'files_owner_ck',
  'settings_singleton_ck',
  'settings_hold_hours_ck',
  'settings_water_rate_satang_ck',
  'settings_electric_rate_satang_ck',
  'settings_bill_issue_day_ck',
  'settings_bill_due_day_ck',
  'settings_geo_lat_ck',
  'settings_geo_lng_ck',
  'settings_map_url_ck',
  'dorm_images_alt_text_ck',
  'nearby_places_distance_m_ck',
  'move_in_fees_amount_satang_ck',
  'move_in_fees_amount_whole_baht_ck',
  'room_types_code_ck',
  'room_types_tour_url_ck',
  'rooms_number_ck',
  'rooms_size_sqm_ck',
  'rooms_monthly_rent_satang_ck',
  'rooms_monthly_rent_whole_baht_ck',
  'rooms_deposit_satang_ck',
  'rooms_deposit_whole_baht_ck',
  'rooms_tour_url_ck',
  'photos_target_ck',
  'room_type_amenities_pk',
  'room_amenities_pk',
  'room_tag_assignments_pk',
  'bookings_reject_reason_ck',
  'bookings_admin_source_ck',
  'bookings_guest_verified_ck',
  'bookings_pending_hold_ck',
  'bookings_contact_phone_ck',
  'bookings_quoted_rent_satang_ck',
  'bookings_quoted_deposit_satang_ck',
  'tenancies_end_date_status_ck',
  'tenancies_dates_ck',
  'tenancies_monthly_rent_satang_ck',
  'tenancies_deposit_satang_ck',
  'tenancies_start_readings_ck',
];

/** Every unique and plain index of migration 0000, with the partial ones of plan A3. */
const INDEXES = [
  'users_email_uq',
  'files_storage_key_uq',
  'floors_number_active_uq',
  'room_types_code_uq',
  'rooms_number_active_uq',
  'photos_file_uq',
  'photos_room_cover_uq',
  'photos_room_type_cover_uq',
  'amenities_code_uq',
  'bookings_one_active_per_room_uq',
  'bookings_one_active_per_email_uq',
  'bookings_contact_phone_idx',
  'tenancies_one_active_per_room_uq',
  'tenancies_one_active_per_user_uq',
  'tenancies_booking_uq',
  // Foreign keys the read model and the delete checks look up.
  'rooms_floor_id_idx',
  'rooms_room_type_id_idx',
  'photos_room_id_idx',
  'photos_room_type_id_idx',
  'bookings_room_id_idx',
  'tenancies_room_id_idx',
];

const databaseName = () => `${workerDatabaseName()}_migrations`;

async function query<Row extends pg.QueryResultRow>(url: string, text: string): Promise<Row[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<Row>(text)).rows;
  } finally {
    await client.end();
  }
}

afterEach(async () => {
  await dropDatabase(databaseName());
});

describe('migrations', () => {
  it('apply to an empty database, and a second run changes nothing', async () => {
    const url = await createEmptyDatabase(databaseName());

    await expect(migrateDatabase(url)).resolves.toEqual({ applied: 2, total: 2 });
    await expect(migrateDatabase(url)).resolves.toEqual({ applied: 0, total: 2 });

    const [counts] = await query<{ settings: number; views: number }>(
      url,
      `SELECT (SELECT count(*)::int FROM settings) AS settings,
              (SELECT count(*)::int FROM pg_views WHERE viewname = 'room_status_view') AS views`,
    );
    expect(counts).toEqual({ settings: 1, views: 1 });
  });

  it('let two migrators start at once: one applies, the other waits and finds nothing to do', async () => {
    const url = await createEmptyDatabase(databaseName());

    const results = await Promise.all([migrateDatabase(url), migrateDatabase(url)]);

    expect(results.map(({ applied }) => applied).sort()).toEqual([0, 2]);
    expect(results.map(({ total }) => total)).toEqual([2, 2]);
  });

  it('create every constraint and index named in the plan', async () => {
    const url = await createEmptyDatabase(databaseName());
    await migrateDatabase(url);

    const constraints = await query<{ name: string }>(
      url,
      "SELECT conname AS name FROM pg_constraint WHERE contype IN ('c', 'p')",
    );
    const indexes = await query<{ name: string }>(
      url,
      "SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public'",
    );

    expect(constraints.map(({ name }) => name)).toEqual(expect.arrayContaining(CHECKS_AND_KEYS));
    expect(indexes.map(({ name }) => name)).toEqual(expect.arrayContaining(INDEXES));
  });
});

describe('migrations that cannot get a lock', () => {
  /** Runs `run` while another session holds what `statement` locks. */
  async function whileHolding<T>(url: string, statement: string, run: () => Promise<T>) {
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(statement);
      return await run();
    } finally {
      await holder.end();
    }
  }

  const failure = (action: Promise<unknown>) =>
    action.then(
      () => {
        throw new Error('expected the migration to fail');
      },
      (error: unknown) => error,
    );

  it('fail with 55P03 instead of queueing behind live traffic, and apply on a retry', async () => {
    const url = await createEmptyDatabase(databaseName());
    await migrateDatabase(url);
    const folder = await mkdtemp(path.join(tmpdir(), 'tew-migrations-test-'));
    try {
      await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
      const journalFile = path.join(folder, 'meta/_journal.json');
      const journal = JSON.parse(await readFile(journalFile, 'utf8')) as {
        entries: { idx: number; when: number; tag: string }[];
      };
      const last = journal.entries.at(-1)!;
      journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: '9999_next' });
      await writeFile(journalFile, JSON.stringify(journal));
      await writeFile(path.join(folder, '9999_next.sql'), 'ALTER TABLE rooms ADD COLUMN x int;');

      const options = { migrationsFolder: folder, lockTimeoutMs: 100 };
      const error = await whileHolding(url, 'LOCK TABLE rooms IN ACCESS SHARE MODE', () =>
        failure(migrateDatabase(url, options)),
      );
      expect(findPgError(error)?.code).toBe('55P03');
      expect(migrationExitCode(error)).toBe(MIGRATION_EXIT_CODES.LOCK_TIMEOUT);

      await expect(migrateDatabase(url, options)).resolves.toEqual({ applied: 1, total: 3 });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('fail with 55P03 while another migrator holds the advisory lock for too long', async () => {
    const url = await createEmptyDatabase(databaseName());
    const error = await whileHolding(
      url,
      "SELECT pg_advisory_lock(hashtext('tew-resident:migrate'))",
      () => failure(migrateDatabase(url, { lockTimeoutMs: 100 })),
    );
    expect(findPgError(error)?.code).toBe('55P03');
  });

  it('exit 75 only for a lock timeout; any other failure is 1', () => {
    expect(MIGRATION_EXIT_CODES).toEqual({ FAILED: 1, LOCK_TIMEOUT: 75 });
    expect(migrationExitCode(new Error('syntax error'))).toBe(1);
  });

  it('say it is safe to run again, not that nothing was applied (it can happen after COMMIT)', () => {
    const lockTimeout = Object.assign(new pg.DatabaseError('lock timeout', 0, 'error'), {
      code: '55P03',
    });
    expect(migrationExitCode(lockTimeout)).toBe(75);
    expect(migrationFailureMessage(lockTimeout)).toMatch(/safe to run .*again/);
    expect(migrationFailureMessage(lockTimeout)).not.toMatch(/nothing was applied/);
    expect(migrationFailureMessage(new Error('syntax error'))).toBe('migration failed');
  });
});

describe('a server that goes silent during a migration', () => {
  it.each(['pg_advisory_lock', 'CREATE TABLE'])(
    'fails the run instead of hanging it (after %s)',
    async (silentAfter) => {
      const url = await createEmptyDatabase(databaseName());
      const relay = await startPostgresRelay(url, { silentAfter });
      try {
        await expect(migrateDatabase(relay.url, { queryTimeoutMs: 300 })).rejects.toThrow();
      } finally {
        await relay.close();
      }
    },
    10_000,
  );

  it('waits longer than the server-side statement limit by default', () => {
    expect(MIGRATION_QUERY_TIMEOUT_MS).toBeGreaterThan(MIGRATION_STATEMENT_TIMEOUT_MS);
  });
});
