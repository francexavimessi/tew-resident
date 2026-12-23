import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
import { rooms } from '../../src/db/schema';
import { createFilesService } from '../../src/modules/files/service';
import { readSeedConfig } from '../../src/seed/config-schema';
import { seedDatabase } from '../../src/seed/load';
import { createLocalStorageDriver } from '../../src/storage/local-driver';
import { createEmptyDatabase, dropDatabase, useTestDb, workerDatabaseName } from '../db';
import { createPhoto } from '../factories';
import { startPostgresRelay } from '../relay';

const SEED_CONFIG = fileURLToPath(new URL('../../seed/dorm.example.json', import.meta.url));

/** Every CHECK and named primary key of migrations 0000 and 0002 (foreign keys use Drizzle's names). */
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
  // 0002
  'sessions_id_ck',
  'rate_events_key_hmac_ck',
  'password_tokens_token_hash_ck',
  'notification_deliveries_attempts_ck',
  'email_verifications_failed_attempts_ck',
  'email_verifications_sends_count_ck',
  'email_verifications_code_hmac_ck',
  'email_verifications_link_token_hash_ck',
  'email_verifications_ip_hmac_ck',
  'email_verifications_code_expiry_ck',
  'email_verifications_link_expiry_ck',
  'email_verifications_consumed_payload_ck',
  'visit_hours_weekday_ck',
  'visit_hours_times_ck',
  'visit_rooms_pk',
  'visit_slots_times_ck',
  'visits_contact_phone_ck',
  'booker_sessions_id_ck',
  'booker_sessions_scope_ck',
  'manage_tokens_token_hash_ck',
  'manage_tokens_target_ck',
  'settings_payment_account_number_ck',
  'settings_promptpay_id_ck',
  'settings_booking_requests_per_day_ck',
  'settings_visit_slot_minutes_ck',
  'settings_visit_capacity_per_slot_ck',
  'settings_visit_horizon_days_ck',
];

/** Every unique and plain index of migrations 0000 and 0002, with the partial ones of plan A3. */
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
  // 0002
  'sessions_user_id_idx',
  'rate_events_kind_key_created_at_idx',
  'password_tokens_token_hash_uq',
  'password_tokens_user_id_idx',
  'notification_deliveries_event_channel_uq',
  'notifications_event_recipient_uq',
  'notifications_recipient_read_at_idx',
  'outbox_events_unprocessed_idx',
  'email_verifications_link_token_hash_uq',
  'email_verifications_unconsumed_created_at_idx',
  'visit_closures_date_uq',
  'visit_rooms_room_id_idx',
  'visit_slots_starts_at_uq',
  'visits_contact_email_idx',
  'visits_active_slot_id_idx',
  'booker_sessions_booking_id_idx',
  'booker_sessions_visit_id_idx',
  'manage_tokens_token_hash_uq',
  'manage_tokens_booking_id_idx',
  'manage_tokens_visit_id_idx',
  'blocklist_entries_active_uq',
  'bookings_contact_email_idx',
  'visits_contact_phone_idx',
  'notification_deliveries_due_idx',
  'outbox_events_entity_idx',
];

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

/** Runs `run` with a temporary copy of the migrations folder whose journal `edit` has changed. */
async function withMigrationsCopy<T>(
  edit: (journal: Journal, folder: string) => Promise<void> | void,
  run: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = await mkdtemp(path.join(tmpdir(), 'tew-migrations-test-'));
  try {
    await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
    const journalFile = path.join(folder, 'meta/_journal.json');
    const journal = JSON.parse(await readFile(journalFile, 'utf8')) as Journal;
    await edit(journal, folder);
    await writeFile(journalFile, JSON.stringify(journal));
    return await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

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

    await expect(migrateDatabase(url)).resolves.toEqual({ applied: 4, total: 4 });
    await expect(migrateDatabase(url)).resolves.toEqual({ applied: 0, total: 4 });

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

    expect(results.map(({ applied }) => applied).sort()).toEqual([0, 4]);
    expect(results.map(({ total }) => total)).toEqual([4, 4]);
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

describe('0002 and 0003 on a database with P1 data', () => {
  const t = useTestDb();

  /** Every P1 table, parents before children. */
  const P1_TABLES = [
    'users',
    'files',
    'settings',
    'dorm_images',
    'nearby_places',
    'floors',
    'room_types',
    'move_in_fees',
    'rooms',
    'photos',
    'amenities',
    'room_type_amenities',
    'room_amenities',
    'room_tags',
    'room_tag_assignments',
    'bookings',
    'tenancies',
  ];

  const STATUSES = 'SELECT room_id, status FROM room_status_view ORDER BY room_id';

  it('applies, and leaves every existing row and room status as it was', async () => {
    const url = await createEmptyDatabase(databaseName());
    await withMigrationsCopy(
      (journal) => void journal.entries.splice(2),
      (p1Folder) =>
        expect(migrateDatabase(url, { migrationsFolder: p1Folder })).resolves.toEqual({
          applied: 2,
          total: 2,
        }),
    );

    // The seed writes with today's schema, so it runs on this worker's migrated database, and its
    // rows are copied, column by column, to the P1 one.
    const files = createFilesService({
      db: t.db,
      storage: createLocalStorageDriver(path.join(tmpdir(), 'tew-migrations-test-unused')),
    });
    await seedDatabase({ db: t.db, files }, await readSeedConfig(SEED_CONFIG), {
      demoActivity: true,
      photos: false,
    });
    const [room] = await t.db.select({ id: rooms.id }).from(rooms).limit(1);
    await createPhoto(t.db, { roomId: room!.id });

    const columns = new Map<string, string>();
    for (const { name, list } of await query<{ name: string; list: string }>(
      url,
      `SELECT table_name AS name,
              string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS list
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name <> 'room_status_view'
       GROUP BY table_name`,
    )) {
      columns.set(name, list);
    }
    expect([...columns.keys()].sort()).toEqual([...P1_TABLES].sort());

    /** Rows as JSON text: numbers and timestamps keep every digit. */
    const readRows = (table: string) =>
      `SELECT coalesce(json_agg(x ORDER BY x::text), '[]')::text AS json
       FROM (SELECT ${columns.get(table)} FROM ${table}) x`;
    const snapshot = async () => {
      const rows: Record<string, string> = {};
      for (const table of P1_TABLES) {
        rows[table] = (await query<{ json: string }>(url, readRows(table)))[0]!.json;
      }
      return { rows, statuses: await query(url, STATUSES) };
    };

    const p1 = new pg.Client({ connectionString: url });
    await p1.connect();
    try {
      await p1.query('DELETE FROM settings');
      for (const table of P1_TABLES) {
        const { rows } = await t.pool.query<{ json: string }>(readRows(table));
        await p1.query(
          `INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`,
          [rows[0]!.json],
        );
      }
    } finally {
      await p1.end();
    }

    const before = await snapshot();
    for (const table of ['settings', 'rooms', 'photos', 'bookings', 'tenancies']) {
      expect(before.rows[table], table).not.toBe('[]');
    }
    expect(new Set(before.statuses.map(({ status }) => status as string)).size).toBe(4);

    await expect(migrateDatabase(url)).resolves.toEqual({ applied: 2, total: 4 });

    expect(await snapshot()).toEqual(before);
    expect(
      await query(
        url,
        `SELECT payment_account_number, promptpay_id, payment_qr_file_id, require_deposit_slip,
                booking_requests_per_day, visits_enabled, visit_slot_minutes,
                visit_capacity_per_slot, visit_horizon_days
         FROM settings`,
      ),
    ).toEqual([
      {
        payment_account_number: null,
        promptpay_id: null,
        payment_qr_file_id: null,
        require_deposit_slip: false,
        booking_requests_per_day: 3,
        visits_enabled: false,
        visit_slot_minutes: 30,
        visit_capacity_per_slot: 2,
        visit_horizon_days: 14,
      },
    ]);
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
    const addNext = async (journal: Journal, folder: string) => {
      const last = journal.entries.at(-1)!;
      journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: '9999_next' });
      await writeFile(path.join(folder, '9999_next.sql'), 'ALTER TABLE rooms ADD COLUMN x int;');
    };
    await withMigrationsCopy(addNext, async (migrationsFolder) => {
      const options = { migrationsFolder, lockTimeoutMs: 100 };
      const error = await whileHolding(url, 'LOCK TABLE rooms IN ACCESS SHARE MODE', () =>
        failure(migrateDatabase(url, options)),
      );
      expect(findPgError(error)?.code).toBe('55P03');
      expect(migrationExitCode(error)).toBe(MIGRATION_EXIT_CODES.LOCK_TIMEOUT);

      await expect(migrateDatabase(url, options)).resolves.toEqual({ applied: 1, total: 5 });
    });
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
