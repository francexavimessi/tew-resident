import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';

import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/** The `tx` argument of `db.transaction(async (tx) => ...)`. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Anything that runs queries: the database or an open transaction. */
export type Queryable = Database | Transaction;

/**
 * The results of independent queries: all at once on the pool, one after the other in a transaction,
 * whose one connection takes one query at a time (pg 9 will refuse a second).
 */
export async function queryAll<Results extends unknown[]>(
  db: Queryable,
  ...queries: { [Index in keyof Results]: () => PromiseLike<Results[Index]> }
): Promise<Results> {
  if (!(db instanceof PgTransaction)) {
    return (await Promise.all(queries.map((query) => query()))) as Results;
  }
  const results: unknown[] = [];
  for (const query of queries) results.push(await query());
  return results as Results;
}

export interface DbConnection {
  db: Database;
  pool: pg.Pool;
  /** Waits for checked-out clients to be released, then closes every connection. */
  close(): Promise<void>;
}

export interface DbTimeouts {
  /** Getting a connection: from the pool when it is full, or a new one from the server. */
  connectMs: number;
  /** One statement, stopped by the server (57014). */
  statementMs: number;
  /**
   * One query, given up by the client: for a server that no longer answers at all. Longer than
   * `statementMs`, so a slow statement normally ends with the server's own error.
   */
  queryMs: number;
  /** Waiting for a row, table or advisory lock (55P03). */
  lockMs: number;
  /** A transaction left open without running anything; the server closes the connection. */
  idleInTransactionMs: number;
}

/** Limits of every connection, so a stuck database, query or lock cannot hold the pool. */
export const DB_TIMEOUTS: DbTimeouts = {
  connectMs: 5_000,
  statementMs: 10_000,
  queryMs: 12_000,
  lockMs: 5_000,
  idleInTransactionMs: 15_000,
};

export interface CreateDbOptions {
  /** Pool size. Defaults to 10. */
  max?: number;
  /** Shown in pg_stat_activity. */
  applicationName?: string;
  /** Overrides of DB_TIMEOUTS, for long-running commands and tests. */
  timeouts?: Partial<DbTimeouts>;
  /**
   * Called when an idle pooled connection fails (for example the server restarts). Without a
   * listener pg would crash the process; the pool drops the broken connection either way.
   */
  onIdleError?: (error: Error) => void;
}

/**
 * Whether the next request may use this connection: nothing is running on it and no transaction is
 * open. After `queryMs` pg gives up on a query but keeps the connection, so a ROLLBACK behind it
 * may never have been sent; the next request would then write into the abandoned transaction.
 */
function isReusable(client: pg.PoolClient): boolean {
  // pg sets this when the server reports that it is ready; it is missing from the types.
  const { readyForQuery } = client as pg.PoolClient & { readyForQuery?: boolean };
  return readyForQuery === true && client.getTransactionStatus() === 'I';
}

/**
 * Opens a connection pool and the Drizzle database on top of it.
 *
 * Never pass Drizzle's `logger` option: it logs every query parameter, which includes emails and
 * phone numbers. Errors are safe to log through `log.ts`, which strips row values from them.
 */
export function createDb(url: string, options: CreateDbOptions = {}): DbConnection {
  const timeouts = { ...DB_TIMEOUTS, ...options.timeouts };
  const pool = new pg.Pool({
    connectionString: url,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'tew-resident-api',
    connectionTimeoutMillis: timeouts.connectMs,
    statement_timeout: timeouts.statementMs,
    query_timeout: timeouts.queryMs,
    lock_timeout: timeouts.lockMs,
    idle_in_transaction_session_timeout: timeouts.idleInTransactionMs,
  });
  pool.on('error', (error) => options.onIdleError?.(error));
  // The pool listens for errors of idle clients only. Without this, a connection that breaks while
  // a transaction is between two statements would crash the process; its next query fails anyway.
  pool.on('connect', (client) => client.on('error', () => undefined));
  // Runs before the pool decides whether to keep the client; it drops one that is ending.
  pool.on('release', (_error, client) => {
    if (!isReusable(client)) void client.end();
  });

  const db = drizzle({ client: pool, schema });
  // Drizzle's own version never releases the client when `begin` fails, which loses a pool slot.
  db.transaction = async (run, config) => {
    const client = await pool.connect();
    try {
      return await drizzle({ client, schema }).transaction(run, config);
    } finally {
      client.release();
    }
  };
  return { db, pool, close: () => pool.end() };
}
