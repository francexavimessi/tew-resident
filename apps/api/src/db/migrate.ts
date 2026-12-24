import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import { isPgError, PG_ERROR } from './errors';

/**
 * The `drizzle` folder of apps/api, seen from the module this code runs in: src/db/migrate.ts, or
 * dist/cli.js once it is bundled. The image ships the folder beside dist/.
 */
export function findMigrationsFolder(moduleUrl: string): string {
  const bundled = fileURLToPath(new URL('../drizzle', moduleUrl));
  return existsSync(bundled) ? bundled : fileURLToPath(new URL('../../drizzle', moduleUrl));
}

export const MIGRATIONS_FOLDER = findMigrationsFolder(import.meta.url);

/** Drizzle records applied migrations here (its defaults). */
const JOURNAL_TABLE = 'drizzle.__drizzle_migrations';

/** Session advisory lock key, so two migrators never run at the same time. */
const MIGRATION_LOCK = "hashtext('tew-resident:migrate')";

/**
 * Limits of the migration session. A migration that has to wait for a lock makes every later query
 * on that table wait behind it, so it gives up quickly; deploy.sh retries (T13).
 */
export const MIGRATION_LOCK_TIMEOUT_MS = 5_000;
export const MIGRATION_STATEMENT_TIMEOUT_MS = 5 * 60_000;
/**
 * One query, given up by the client: for a server that no longer answers at all. Longer than the
 * statement limit, so a slow statement normally ends with the server's own error.
 */
export const MIGRATION_QUERY_TIMEOUT_MS = MIGRATION_STATEMENT_TIMEOUT_MS + 10_000;
const CONNECT_TIMEOUT_MS = 5_000;

/**
 * Exit codes of `cli migrate`. 75 is EX_TEMPFAIL: try again. Usually nothing was applied, but
 * the lock timeout can also come after COMMIT, while counting; running again is safe either way.
 */
export const MIGRATION_EXIT_CODES = { FAILED: 1, LOCK_TIMEOUT: 75 } as const;

export function migrationExitCode(error: unknown): number {
  return isPgError(error, PG_ERROR.LOCK_NOT_AVAILABLE)
    ? MIGRATION_EXIT_CODES.LOCK_TIMEOUT
    : MIGRATION_EXIT_CODES.FAILED;
}

/** Log message for a failed run. */
export function migrationFailureMessage(error: unknown): string {
  return migrationExitCode(error) === MIGRATION_EXIT_CODES.LOCK_TIMEOUT
    ? 'migration gave up waiting for a lock (55P03); it is safe to run it again'
    : 'migration failed';
}

export interface MigrateOptions {
  migrationsFolder?: string;
  lockTimeoutMs?: number;
  statementTimeoutMs?: number;
  queryTimeoutMs?: number;
}

export interface MigrationResult {
  /** Migrations applied by this run. 0 when the database was already up to date. */
  applied: number;
  /** Migrations recorded in the database after this run. */
  total: number;
}

async function countApplied(client: pg.Client): Promise<number> {
  // Two queries: a missing table fails at parse time even inside an untaken CASE branch.
  const journal = await client.query<{ exists: boolean }>(
    `SELECT to_regclass('${JOURNAL_TABLE}') IS NOT NULL AS exists`,
  );
  if (!journal.rows[0]?.exists) return 0;
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${JOURNAL_TABLE}`,
  );
  return rows[0]?.count ?? 0;
}

/**
 * Applies pending SQL migrations from `migrationsFolder` in one transaction (Drizzle's migrator)
 * on a single connection that holds a session advisory lock: a second migrator waits, then finds
 * nothing to do. Running it again on an up-to-date database changes nothing.
 *
 * Waiting for any lock (a table in use, or the other migrator) longer than `lockTimeoutMs` fails
 * with 55P03. It is safe to run again (see migrationExitCode). A server that stops answering fails
 * the run after `queryTimeoutMs`, and once more for the rollback.
 */
export async function migrateDatabase(
  url: string,
  {
    migrationsFolder = MIGRATIONS_FOLDER,
    lockTimeoutMs = MIGRATION_LOCK_TIMEOUT_MS,
    statementTimeoutMs = MIGRATION_STATEMENT_TIMEOUT_MS,
    queryTimeoutMs = MIGRATION_QUERY_TIMEOUT_MS,
  }: MigrateOptions = {},
): Promise<MigrationResult> {
  const client = new pg.Client({
    connectionString: url,
    application_name: 'tew-resident-migrate',
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    lock_timeout: lockTimeoutMs,
    statement_timeout: statementTimeoutMs,
    query_timeout: queryTimeoutMs,
  });
  await client.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(${MIGRATION_LOCK})`);
    const before = await countApplied(client);
    await migrate(drizzle({ client }), { migrationsFolder });
    const total = await countApplied(client);
    return { applied: total - before, total };
  } finally {
    // Closing the session also releases the advisory lock.
    await client.end();
  }
}
