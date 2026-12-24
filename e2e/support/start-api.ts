/**
 * webServer command for the API (playwright.config.ts): makes the e2e database and pictures from
 * scratch, then runs the production build of the API in the foreground. Playwright waits for
 * /api/health/live and stops the whole process group at the end of the run.
 *
 *   1. drop and create the `_e2e` database; empty UPLOADS_DIR
 *   2. migrate and seed it (`--demo-activity`: bookings, tenancies and their sentinel PII)
 *   3. node apps/api/dist/server.js
 *
 * Run with Node's type stripping: `node e2e/support/start-api.ts`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import { apiEnvironment } from './api-env.ts';
import { e2eDatabaseUrl, recreateDatabase } from './db.ts';
import { API_PORT, HOST, REPO_ROOT, SEED_CONFIG_PATH, UPLOADS_DIR } from './stack.ts';

const API_DIR = path.join(REPO_ROOT, 'apps/api');
const SERVER = path.join(API_DIR, 'dist/server.js');
const TSX = path.join(API_DIR, 'node_modules/.bin/tsx');

if (!existsSync(SERVER)) {
  throw new Error(
    'apps/api/dist/server.js is missing: run `pnpm --filter @tew-resident/api build`.',
  );
}

const databaseUrl = e2eDatabaseUrl();
const env = { ...process.env, ...apiEnvironment({ siteIndexable: false }) };

function run(label: string, args: string[]): void {
  const result = spawnSync(TSX, args, { cwd: API_DIR, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`e2e ${label} failed (exit ${result.status})`);
}

await recreateDatabase(databaseUrl);
rmSync(UPLOADS_DIR, { recursive: true, force: true });
mkdirSync(UPLOADS_DIR, { recursive: true });
run('migrate', ['src/cli.ts', 'migrate']);
run('seed', ['src/cli.ts', 'seed', '--config', SEED_CONFIG_PATH, '--demo-activity']);

const server = spawn(process.execPath, [SERVER], {
  cwd: API_DIR,
  env: { ...env, HOST, PORT: String(API_PORT) },
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.kill(signal));
}
server.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
