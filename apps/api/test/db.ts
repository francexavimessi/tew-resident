import pg from 'pg';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';

import { createDb, type Database, type DbConnection } from '../src/db/client';
import { findPgError, PG_ERROR } from '../src/db/errors';
import { databaseUrl } from './database-url';

const DUPLICATE_DATABASE = '42P04';

async function withAdminClient<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({
    connectionString: inject('testDatabase').adminUrl,
    application_name: 'tew-resident-test-admin',
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates `name` as a copy of the migrated template unless it exists, and returns its URL.
 * Copying takes a fraction of a second, so tests never run migrations themselves.
 */
export async function createDatabaseFromTemplate(name: string): Promise<string> {
  const { adminUrl, templateName } = inject('testDatabase');
  await withAdminClient(async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (existing.rowCount) return;
    try {
      await client.query(
        `CREATE DATABASE ${client.escapeIdentifier(name)} TEMPLATE ${client.escapeIdentifier(templateName)}`,
      );
    } catch (error) {
      if (findPgError(error)?.code !== DUPLICATE_DATABASE) throw error;
    }
  });
  return databaseUrl(adminUrl, name);
}

/** Creates an empty database (no migrations) for tests of the migrator itself. */
export async function createEmptyDatabase(name: string): Promise<string> {
  const { adminUrl } = inject('testDatabase');
  await dropDatabase(name);
  await withAdminClient((client) =>
    client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`),
  );
  return databaseUrl(adminUrl, name);
}

export async function dropDatabase(name: string): Promise<void> {
  await withAdminClient((client) =>
    client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`),
  );
}

/**
 * This worker's own database name. Vitest runs one test file at a time per worker, and
 * VITEST_POOL_ID is unique among the workers running at the same time.
 * Names starting with it (`<name>_something`) are also cleaned up after the run.
 */
export function workerDatabaseName(): string {
  return `${inject('testDatabase').workerPrefix}${process.env.VITEST_POOL_ID ?? '1'}`;
}

async function listTables(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  return rows.map(({ tablename }) => tablename);
}

/**
 * Empties every table of the public schema (new tables of later migrations included) and puts
 * back the default settings row, as migration 0000 left it. Drizzle's migration journal lives in
 * the `drizzle` schema and is kept.
 */
async function resetDatabase(pool: pg.Pool, tables: readonly string[]): Promise<void> {
  const list = tables.map((table) => pg.escapeIdentifier(table)).join(', ');
  await pool.query(
    `TRUNCATE ${list} RESTART IDENTITY CASCADE; INSERT INTO settings (id) VALUES (1);`,
  );
}

export interface TestDb {
  /** Drizzle database on this worker's database. */
  readonly db: Database;
  /** The pool under `db`, for raw SQL. */
  readonly pool: pg.Pool;
  readonly url: string;
}

/**
 * Call once at the top of an integration test file. Before the file: copies the migrated template
 * into this worker's database (if not done yet) and connects. Before each test: empties every
 * table. After the file: closes the pool.
 */
export function useTestDb(): TestDb {
  let connection: DbConnection | undefined;
  let url: string | undefined;
  let tables: string[] = [];

  beforeAll(async () => {
    url = await createDatabaseFromTemplate(workerDatabaseName());
    connection = createDb(url, { max: 4, applicationName: 'tew-resident-test' });
    tables = await listTables(connection.pool);
  });

  beforeEach(async () => {
    await resetDatabase(connected().pool, tables);
  });

  afterAll(async () => {
    await connection?.close();
  });

  function connected(): DbConnection {
    if (!connection) throw new Error('useTestDb: the database is not connected before beforeAll');
    return connection;
  }

  return {
    get db() {
      return connected().db;
    },
    get pool() {
      return connected().pool;
    },
    get url() {
      if (!url) throw new Error('useTestDb: the database URL is known after beforeAll');
      return url;
    },
  };
}

/**
 * Awaits `action`, which must fail with a Postgres error, and returns that error (unwrapped from
 * Drizzle's DrizzleQueryError). Assert on `code` and `constraint`.
 */
export async function catchPgError(action: PromiseLike<unknown>): Promise<pg.DatabaseError> {
  let caught: unknown;
  try {
    await action;
  } catch (error) {
    caught = error;
  }
  if (caught === undefined) throw new Error('Expected a Postgres error, but the query succeeded');
  const pgError = findPgError(caught);
  if (!pgError) {
    throw caught instanceof Error
      ? caught
      : new Error('Expected a Postgres error, but something else was thrown', { cause: caught });
  }
  return pgError;
}

export { PG_ERROR };
