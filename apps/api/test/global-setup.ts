import pg from 'pg';
import type { TestProject } from 'vitest/node';

import { migrateDatabase } from '../src/db/migrate';
import {
  databaseUrl,
  resolveTestDatabaseUrl,
  testDatabaseTarget,
  type TestDatabaseTarget,
} from './database-url';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabase: TestDatabaseTarget;
  }
}

async function withAdminClient<T>(
  target: TestDatabaseTarget,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({
    connectionString: target.adminUrl,
    application_name: 'tew-resident-test-setup',
  });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `Integration tests cannot reach Postgres at ${target.server}. Start it with ` +
        '`docker compose up -d --wait db`, or point TEST_DATABASE_URL at another server.',
      { cause: error },
    );
  }
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Drops the template and every worker database, including leftovers of an interrupted run. */
async function dropTestDatabases(client: pg.Client, target: TestDatabaseTarget): Promise<void> {
  const { rows } = await client.query<{ datname: string }>(
    'SELECT datname FROM pg_database WHERE datname = $1 OR starts_with(datname, $2)',
    [target.templateName, target.workerPrefix],
  );
  for (const { datname } of rows) {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(datname)} WITH (FORCE)`);
  }
}

/**
 * Runs once per test run, before any integration test file: creates a fresh template database
 * and applies every migration to it with the same code as `pnpm db:migrate`. Each worker then
 * copies the template (test/db.ts). One run at a time per database server: a second concurrent
 * run would drop the first run's databases.
 */
export default async function setup(project: TestProject) {
  const target = testDatabaseTarget(resolveTestDatabaseUrl());

  await withAdminClient(target, async (client) => {
    await dropTestDatabases(client, target);
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(target.templateName)}`);
  });
  await migrateDatabase(databaseUrl(target.adminUrl, target.templateName));

  project.provide('testDatabase', target);

  return async () => {
    await withAdminClient(target, (client) => dropTestDatabases(client, target));
  };
}
