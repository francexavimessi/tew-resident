import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { loadEnv } from '../config/env';
import { createDb, DB_TIMEOUTS } from './client';

/** A server that accepts connections and never says anything: how a blackholed database looks. */
let blackhole: Server;
let sockets: Socket[];
let url: string;

beforeEach(async () => {
  sockets = [];
  blackhole = createServer((socket) => void sockets.push(socket.on('error', () => undefined)));
  await new Promise<void>((resolve) => blackhole.listen(0, '127.0.0.1', resolve));
  url = `postgres://app:unused@127.0.0.1:${(blackhole.address() as AddressInfo).port}/app`;
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => blackhole.close(resolve));
});

describe('createDb timeouts', () => {
  it('has a limit for connecting, statements, locks and idle transactions', () => {
    expect(DB_TIMEOUTS).toEqual({
      connectMs: 5_000,
      statementMs: 10_000,
      queryMs: 12_000,
      lockMs: 5_000,
      idleInTransactionMs: 15_000,
    });
  });

  it('stops waiting for a database that never answers and frees the pool', async () => {
    const connection = createDb(url, { max: 1, timeouts: { connectMs: 100 } });
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => connection.pool.query('SELECT 1')),
    );
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected']);
    expect(connection.pool.waitingCount).toBe(0);
    await connection.close();
  });
});

describe('GET /api/health with a blackholed database', () => {
  it('answers 503 within its own limit, and repeated checks do not pile up in the pool', async () => {
    const connection = createDb(url, { max: 1, timeouts: { connectMs: 400 } });
    const app = buildApp(loadEnv({ DATABASE_URL: url, NODE_ENV: 'test', LOG_LEVEL: 'silent' }), {
      db: connection.db,
      health: { timeoutMs: 50 },
    });
    const started = performance.now();
    const checks = await Promise.all(
      Array.from({ length: 5 }, () => app.inject({ method: 'GET', url: '/api/health' })),
    );
    expect(checks.map((res) => res.statusCode)).toEqual([503, 503, 503, 503, 503]);
    expect(performance.now() - started).toBeLessThan(350);
    // One attempt is still under way; no other check is queued behind it.
    expect(connection.pool.waitingCount).toBe(0);

    // The attempt itself ends at the connection limit and leaves nothing behind.
    await expect.poll(() => connection.pool.totalCount, { timeout: 2_000 }).toBe(0);
    expect(connection.pool.waitingCount).toBe(0);
    await connection.close();
  });
});
