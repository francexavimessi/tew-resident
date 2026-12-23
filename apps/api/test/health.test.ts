import { describe, expect, it } from 'vitest';

import { buildApp, type BuildAppOptions } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createDb } from '../src/db/client';
import { HEALTH_DB_TIMEOUT_MS } from '../src/modules/health/routes';
import { useTestDb } from './db';

/**
 * /api/health (plan A6, AC-28): DB `SELECT 1` within 2 seconds → 200, else 503. The body has only
 * `status`, `db` and `version` (P2 adds `jobs`), never a connection string or an error text.
 * /api/health/live answers as long as the process runs, database or not (Docker healthcheck).
 */

const t = useTestDb();

/** Nothing listens on port 1, so a connection is refused at once. */
const UNREACHABLE_URL = 'postgres://health_user:health-test-password@127.0.0.1:1/health_db';

function buildTestApp(options: BuildAppOptions, env: Record<string, string> = {}) {
  return buildApp(
    loadEnv({
      DATABASE_URL: t.url,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      APP_VERSION: '3f2a9c1',
      ...env,
    }),
    options,
  );
}

function expectNoInternals(body: string, url: string) {
  for (const secret of [
    url,
    'health_user',
    'health-test-password',
    'health_db',
    '127.0.0.1',
    'ECONNREFUSED',
    'postgres',
  ]) {
    expect(body).not.toContain(secret);
  }
}

describe('GET /api/health', () => {
  it('answers 200 with status, db and version when the database answers', async () => {
    const res = await buildTestApp({ db: t.db }).inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok', version: '3f2a9c1' });
    expect(res.headers['cache-control']).toBe('no-store');
    expectNoInternals(res.body, t.url);
  });

  it('answers 503 when the database refuses connections, with nothing internal in the body', async () => {
    const connection = createDb(UNREACHABLE_URL, { max: 1 });
    try {
      const res = await buildTestApp({ db: connection.db }).inject({
        method: 'GET',
        url: '/api/health',
      });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ status: 'error', db: 'error', version: '3f2a9c1' });
      expect(res.headers['cache-control']).toBe('no-store');
      expectNoInternals(res.body, UNREACHABLE_URL);
    } finally {
      await connection.close();
    }
  });

  it(`answers 503 when the database does not answer within ${HEALTH_DB_TIMEOUT_MS} ms`, async () => {
    expect(HEALTH_DB_TIMEOUT_MS).toBe(2000);
    const never = () => new Promise<never>(() => undefined);
    const app = buildTestApp({ db: t.db, health: { ping: never, timeoutMs: 50 } });
    const started = performance.now();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'error', db: 'error', version: '3f2a9c1' });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('reports the default version "dev" when APP_VERSION is not set', async () => {
    const app = buildApp(loadEnv({ DATABASE_URL: t.url, NODE_ENV: 'test', LOG_LEVEL: 'silent' }), {
      db: t.db,
    });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ status: 'ok', db: 'ok', version: 'dev' });
  });
});

describe('GET /api/health/live', () => {
  it('answers 200 while the database is down', async () => {
    const connection = createDb(UNREACHABLE_URL, { max: 1 });
    try {
      const res = await buildTestApp({ db: connection.db }).inject({
        method: 'GET',
        url: '/api/health/live',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
      expect(res.headers['cache-control']).toBe('no-store');
    } finally {
      await connection.close();
    }
  });

  it('answers 200 on an app built without a database', async () => {
    const res = await buildTestApp({}).inject({ method: 'GET', url: '/api/health/live' });
    expect(res.statusCode).toBe(200);
  });
});
