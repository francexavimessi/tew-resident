import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { buildApp, type BuildAppOptions } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createDb } from '../src/db/client';
import { jobHeartbeats } from '../src/db/schema';
import { HEALTH_DB_TIMEOUT_MS } from '../src/modules/health/routes';
import { useTestDb } from './db';

/**
 * /api/health (plan A6, AC-28): DB `SELECT 1` within 2 seconds and working background jobs → 200,
 * else 503. The body has only `status`, `db`, `jobs` and `version`, never a connection string or an
 * error text.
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
  it('answers 200 with status, db, jobs and version when the database answers', async () => {
    const res = await buildTestApp({ db: t.db }).inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok', jobs: 'starting', version: '3f2a9c1' });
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
    expect(res.json()).toMatchObject({ status: 'ok', db: 'ok', version: 'dev' });
  });
});

describe('GET /api/health: the background jobs', () => {
  const MINUTE = 60_000;
  const minutesAgo = (minutes: number | null) =>
    minutes === null ? null : sql`now() - make_interval(secs => ${minutes * 60})`;
  /** What the worker wrote, in minutes ago; null: never. */
  const beat = (name: string, times: { started: number | null; ok: number | null }) =>
    t.db.insert(jobHeartbeats).values({
      name,
      startedAt: minutesAgo(times.started),
      lastRunAt: minutesAgo(times.ok),
      lastOkAt: minutesAgo(times.ok),
      details: { internal: 1 },
    });
  async function health(apiMinutes: number) {
    const app = buildTestApp({ db: t.db, health: { uptimeMs: () => apiMinutes * MINUTE } });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.body).not.toMatch(/sweep|dispatch|internal/);
    const { jobs, status, ...rest } = res.json<Record<string, string>>();
    expect(rest).toEqual({ db: 'ok', version: '3f2a9c1' });
    expect(status).toBe(res.statusCode === 200 ? 'ok' : 'error');
    return [res.statusCode, jobs];
  }
  const both = async (times: { started: number | null; ok: number | null }) => {
    await beat('hold-sweep', times);
    await beat('notification-dispatch', times);
  };

  it('no heartbeat: starting while the API is new, then stale', async () => {
    expect(await health(1)).toEqual([200, 'starting']);
    expect(await health(4.9)).toEqual([200, 'starting']);
    expect(await health(5)).toEqual([503, 'stale']);
  });

  it('never worked: starting while the worker is new, then stale', async () => {
    await both({ started: 4, ok: null });
    expect(await health(600)).toEqual([200, 'starting']);
    await t.db.update(jobHeartbeats).set({ startedAt: sql`now() - interval '6 minutes'` });
    expect(await health(600)).toEqual([503, 'stale']);
  });

  it('worked within 5 minutes: ok', async () => {
    await both({ started: 6000, ok: 4.9 });
    expect(await health(600)).toEqual([200, 'ok']);
  });

  it('worked 6 minutes ago: stale, also when the API or the worker has just started', async () => {
    await both({ started: 6000, ok: 6 });
    expect(await health(600)).toEqual([503, 'stale']);
    expect(await health(0)).toEqual([503, 'stale']);
    await t.db.update(jobHeartbeats).set({ startedAt: sql`now()` });
    expect(await health(600)).toEqual([503, 'stale']);
  });

  it('is as good as the worse of the two jobs, and the daily jobs do not count', async () => {
    await beat('hold-sweep', { started: 100, ok: 1 });
    expect(await health(1)).toEqual([200, 'starting']);
    expect(await health(600)).toEqual([503, 'stale']);
    // One stopped working, the other has not had its turn yet.
    await t.db.update(jobHeartbeats).set({ lastOkAt: sql`now() - interval '6 minutes'` });
    expect(await health(1)).toEqual([503, 'stale']);
    await t.db.update(jobHeartbeats).set({ lastOkAt: sql`now()` });
    await beat('notification-dispatch', { started: 100, ok: 1 });
    await beat('housekeeping', { started: 100, ok: 9999 });
    expect(await health(600)).toEqual([200, 'ok']);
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
