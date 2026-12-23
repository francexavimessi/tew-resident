/**
 * The e2e database: `tew_resident_e2e` on the compose `db` server, next to the development and
 * unit-test databases. It is dropped and seeded again at the start of every run (start-api.ts),
 * so the name must end in `_e2e`: a development or production URL can never be used by mistake.
 */
import pg from 'pg';

export const DEFAULT_E2E_DATABASE_URL =
  'postgres://tew:tew_local_only@127.0.0.1:5432/tew_resident_e2e';

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

/** E2E_DATABASE_URL, else the local default; refused unless its database name ends in `_e2e`. */
export function e2eDatabaseUrl(): string {
  const url = process.env.E2E_DATABASE_URL || DEFAULT_E2E_DATABASE_URL;
  if (!/^[a-z][a-z0-9_]{0,40}_e2e$/.test(databaseName(url))) {
    throw new Error(
      'E2E_DATABASE_URL must name a database that ends in "_e2e" (lowercase letters, digits and ' +
        'underscores), for example .../tew_resident_e2e.',
    );
  }
  return url;
}

async function withClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'tew-resident-e2e' });
  try {
    await client.connect();
  } catch (error) {
    const { hostname, port } = new URL(url);
    throw new Error(
      `e2e cannot reach Postgres at ${hostname}:${port || '5432'}. Start it with \`pnpm db:up\`.`,
      { cause: error },
    );
  }
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Drops the e2e database (closing its connections) and creates it empty. */
export async function recreateDatabase(url: string): Promise<void> {
  const name = databaseName(url);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  await withClient(admin.toString(), async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
  });
}

/** Runs `run` with a connection to the e2e database, for tests that change or read rows. */
export function withE2eDb<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(e2eDatabaseUrl(), run);
}
