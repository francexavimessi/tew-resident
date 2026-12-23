import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createDb, type Queryable, queryAll } from '../../src/db/client';
import { catchPgError, useTestDb } from '../db';
import { startPostgresRelay } from '../relay';

/** Limits of every pooled connection (B2): a stuck query or lock cannot hold the pool for long. */

const t = useTestDb();

describe('createDb session limits', () => {
  it('sets statement, lock and idle-in-transaction timeouts on every connection', async () => {
    const connection = createDb(t.url, { max: 1 });
    try {
      const { rows } = await connection.pool.query(
        `SELECT current_setting('statement_timeout') AS statement,
                current_setting('lock_timeout') AS lock,
                current_setting('idle_in_transaction_session_timeout') AS idle`,
      );
      expect(rows).toEqual([{ statement: '10s', lock: '5s', idle: '15s' }]);
    } finally {
      await connection.close();
    }
  });

  it('cancels a statement that runs too long (57014) and keeps working', async () => {
    const connection = createDb(t.url, { max: 1, timeouts: { statementMs: 50 } });
    try {
      const error = await catchPgError(connection.pool.query('SELECT pg_sleep(5)'));
      expect(error.code).toBe('57014');
      await expect(connection.pool.query('SELECT 1')).resolves.toBeDefined();
    } finally {
      await connection.close();
    }
  });

  it('gives up on a lock another session holds (55P03)', async () => {
    const connection = createDb(t.url, { max: 1, timeouts: { lockMs: 50 } });
    const holder = await t.pool.connect();
    try {
      await holder.query('BEGIN; LOCK TABLE rooms IN ACCESS EXCLUSIVE MODE');
      const error = await catchPgError(connection.pool.query('SELECT count(*) FROM rooms'));
      expect(error.code).toBe('55P03');
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
      await connection.close();
    }
  });

  it('drops an open connection whose server has gone silent', async () => {
    const relay = await startPostgresRelay(t.url);
    const connection = createDb(relay.url, { max: 1, timeouts: { queryMs: 100 } });
    try {
      await connection.pool.query('SELECT 1');
      relay.goSilent();
      await expect(connection.pool.query('SELECT 1')).rejects.toThrow(/timeout/i);
      expect(connection.pool.totalCount).toBe(0);
    } finally {
      await relay.close();
      await connection.close();
    }
  });
});

describe('connections after a transaction', () => {
  const backendPid = async (db: Queryable) => {
    const { rows } = await db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    return rows[0]?.pid;
  };

  it('are reused after a commit, a rollback and a failed statement', async () => {
    const connection = createDb(t.url, { max: 1 });
    try {
      const pid = await backendPid(connection.db);
      expect(await connection.db.transaction(backendPid)).toBe(pid);
      await expect(
        connection.db.transaction(() => Promise.reject(new Error('changed my mind'))),
      ).rejects.toThrow('changed my mind');
      await expect(
        connection.db.transaction((tx) => tx.execute(sql`SELECT 1/0`)),
      ).rejects.toThrow();
      expect(await backendPid(connection.db)).toBe(pid);
      expect(connection.pool.totalCount).toBe(1);
    } finally {
      await connection.close();
    }
  });

  it.each(['a statement', 'begin'])(
    'are dropped when the server goes silent during %s',
    async (moment) => {
      const relay = await startPostgresRelay(t.url);
      const connection = createDb(relay.url, { max: 1, timeouts: { queryMs: 200 } });
      try {
        await connection.pool.query('SELECT 1');
        if (moment === 'begin') relay.goSilent();
        await expect(
          connection.db.transaction(async (tx) => {
            relay.goSilent();
            await tx.execute(sql`SELECT 1`);
          }),
        ).rejects.toThrow();
        expect(connection.pool.totalCount).toBe(0);

        // The only slot of the pool is free again.
        relay.resume();
        await expect(connection.pool.query('SELECT 1')).resolves.toBeDefined();
      } finally {
        await relay.close();
        await connection.close();
      }
    },
  );

  it('never carry an abandoned transaction into the next request', async () => {
    const connection = createDb(t.url, { max: 1, timeouts: { queryMs: 500 } });
    // Set up without the short limit: only the abandoned transaction should run into it.
    await t.pool.query('CREATE TABLE leftovers (source text)');
    try {
      await expect(
        connection.db.transaction(async (tx) => {
          await tx.execute(sql`INSERT INTO leftovers VALUES ('abandoned')`);
          await tx.execute(sql`SELECT pg_sleep(1.5)`); // the client gives up, then its rollback too
        }),
      ).rejects.toThrow();
      await connection.pool.query("INSERT INTO leftovers VALUES ('next request')");

      // Seen from another connection, so only committed rows count.
      await expect
        .poll(
          async () => (await t.pool.query<{ source: string }>('SELECT source FROM leftovers')).rows,
        )
        .toEqual([{ source: 'next request' }]);
    } finally {
      await connection.close();
      await t.pool.query('DROP TABLE IF EXISTS leftovers');
    }
  });

  it('are dropped when released by hand with an open transaction', async () => {
    const connection = createDb(t.url, { max: 1 });
    try {
      const client = await connection.pool.connect();
      await client.query('BEGIN');
      client.release();
      expect(connection.pool.totalCount).toBe(0);
    } finally {
      await connection.close();
    }
  });

  it('may be closed by the server during a transaction without crashing the process', async () => {
    const connection = createDb(t.url, { max: 1, timeouts: { idleInTransactionMs: 50 } });
    try {
      await expect(
        connection.db.transaction(async (tx) => {
          await new Promise((resolve) => setTimeout(resolve, 400));
          await tx.execute(sql`SELECT 1`);
        }),
      ).rejects.toThrow();
      await expect(connection.pool.query('SELECT 1')).resolves.toBeDefined();
    } finally {
      await connection.close();
    }
  });
});

describe('queryAll', () => {
  it('runs one query at a time in a transaction, and all at once on the pool', async () => {
    let running = 0;
    let most = 0;
    const query = (value: number) => async (db: Queryable) => {
      running += 1;
      most = Math.max(most, running);
      const { rows } = await db.execute<{ value: number }>(sql`SELECT ${value}::int AS value`);
      running -= 1;
      return rows[0]?.value;
    };
    const both = (db: Queryable) =>
      queryAll(
        db,
        () => query(1)(db),
        () => query(2)(db),
      );
    expect(await t.db.transaction(both)).toEqual([1, 2]);
    expect(most).toBe(1);
    expect(await both(t.db)).toEqual([1, 2]);
    expect(most).toBe(2);
  });
});
