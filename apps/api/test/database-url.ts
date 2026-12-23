import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** The `db` service of compose.yaml (local-only credentials). */
export const DEFAULT_TEST_DATABASE_URL =
  'postgres://tew:tew_local_only@127.0.0.1:5432/tew_resident_test';

const ROOT_ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));

/** TEST_DATABASE_URL from the environment, else from the repo's .env, else the local default. */
export function resolveTestDatabaseUrl(): string {
  const fromEnv = process.env.TEST_DATABASE_URL;
  if (fromEnv) return fromEnv;
  if (existsSync(ROOT_ENV_FILE)) {
    const fromFile = parseEnv(readFileSync(ROOT_ENV_FILE, 'utf8')).TEST_DATABASE_URL;
    if (fromFile) return fromFile;
  }
  return DEFAULT_TEST_DATABASE_URL;
}

/** Where the integration tests create their databases. Passed to workers with provide/inject. */
export interface TestDatabaseTarget {
  /** Same server and credentials, `postgres` maintenance database: for CREATE/DROP DATABASE. */
  adminUrl: string;
  /** Migrated once per run; worker databases are copies of it. */
  templateName: string;
  /** Worker databases are `<prefix><VITEST_POOL_ID>`. Every database with it is dropped per run. */
  workerPrefix: string;
  /** host:port without credentials, for error messages. */
  server: string;
}

/**
 * The database named in TEST_DATABASE_URL is only a name prefix: the tests create and drop
 * `<name>_template` and `<name>_w<N>` and never touch `<name>` itself. The name must end in `_test`
 * so a development or production URL can never be used by mistake.
 */
export function testDatabaseTarget(url: string): TestDatabaseTarget {
  const parsed = new URL(url);
  const name = decodeURIComponent(parsed.pathname.slice(1));
  if (!/^[a-z][a-z0-9_]{0,40}_test$/.test(name)) {
    throw new Error(
      'TEST_DATABASE_URL must name a database that ends in "_test" (lowercase letters, digits and ' +
        'underscores), for example .../tew_resident_test.',
    );
  }
  return {
    adminUrl: databaseUrl(url, 'postgres'),
    templateName: `${name}_template`,
    workerPrefix: `${name}_w`,
    server: `${parsed.hostname}:${parsed.port || '5432'}`,
  };
}

/** `url` with its database name replaced. */
export function databaseUrl(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}
