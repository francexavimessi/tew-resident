import { and, asc, eq, sql } from 'drizzle-orm';
import type pg from 'pg';

import { bangkokDay } from '../src/db/clock';
import type { Database, Queryable, Transaction } from '../src/db/client';
import { auditLogs, bookings, manageTokens, outboxEvents } from '../src/db/schema';
import { roomStatusView } from '../src/db/views';
import { DomainError } from '../src/http/errors';
import type { Booker } from '../src/modules/booker/session';
import { createToken } from '../src/security/tokens';

/** Helpers of the tests of bookings and tenancies (T21). */

/** What happened: `ok`, or the code of the DomainError. Any other error fails the test. */
export async function outcomeOf(action: Promise<unknown>): Promise<string> {
  try {
    await action;
    return 'ok';
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
}

export async function errorOf(action: Promise<unknown>): Promise<DomainError> {
  try {
    await action;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
}

/** Today in Bangkok plus `days`, by the database. */
export async function day(db: Queryable, days = 0): Promise<string> {
  const { rows } = await db.execute<{ day: string }>(
    sql`SELECT ${bangkokDay(sql`now() + make_interval(days => ${days})`)} AS day`,
  );
  return rows[0]?.day ?? '';
}

export async function roomStatus(db: Queryable, roomId: string) {
  const [row] = await db
    .select({ status: roomStatusView.status })
    .from(roomStatusView)
    .where(eq(roomStatusView.roomId, roomId));
  return row?.status;
}

export async function bookingRow(db: Queryable, id: string) {
  const [row] = await db.select().from(bookings).where(eq(bookings.id, id));
  if (!row) throw new Error('no booking');
  return row;
}

/**
 * For audit rows: the order in which they were written. `created_at` is the start of the
 * transaction, and the clock of the database can step back between two of them. Transactions get
 * their id at their first write (`xmin`), and count their statements (`cmin`). A savepoint has an id
 * of its own, later than the one of its transaction.
 */
export const asWritten = sql`${auditLogs}.xmin::text::bigint, ${auditLogs}.cmin::text::bigint`;

/** The actions recorded about a row, oldest first. */
export async function audits(db: Queryable, entityId: string) {
  return db
    .select({
      action: auditLogs.action,
      actorKind: auditLogs.actorKind,
      actorUserId: auditLogs.actorUserId,
      data: auditLogs.data,
    })
    .from(auditLogs)
    .where(eq(auditLogs.entityId, entityId))
    .orderBy(asWritten);
}

/** The types of the events about a row, oldest first. */
export async function events(db: Queryable, entityId: string): Promise<string[]> {
  const rows = await db
    .select({ type: outboxEvents.type })
    .from(outboxEvents)
    .where(eq(outboxEvents.entityId, entityId))
    .orderBy(asc(outboxEvents.id));
  return rows.map(({ type }) => type);
}

export async function addManageLink(db: Queryable, bookingId: string): Promise<void> {
  await db.insert(manageTokens).values({ bookingId, tokenHash: createToken().hash });
}

export const openLinks = (db: Queryable, bookingId: string) =>
  db.$count(
    manageTokens,
    and(eq(manageTokens.bookingId, bookingId), sql`${manageTokens.revokedAt} IS NULL`),
  );

export const emailSession = (email: string): Booker => ({
  sessionId: 'test',
  openedAt: new Date(),
  email,
  scope: 'EMAIL',
  bookingId: null,
  visitId: null,
});
export const itemSession = (email: string, bookingId: string): Booker => ({
  ...emailSession(email),
  scope: 'ITEM',
  bookingId,
});

const stillOpen = new Set<() => Promise<void>>();

/** Rolls back what a failed test left open. For `afterEach`. */
export async function releaseHeld(): Promise<void> {
  await Promise.allSettled([...stillOpen].map((rollback) => rollback()));
}

/** Runs `work` in a transaction that stays open, with its locks, until `commit` or `rollback`. */
export async function holdOpen<T>(db: Database, work: (tx: Transaction) => Promise<T>) {
  const undo = new Error('rolled back by the test');
  let end: (how: 'commit' | 'rollback') => void = () => undefined;
  const ended = new Promise<'commit' | 'rollback'>((resolve) => (end = resolve));
  let started: (result: { tx: Transaction; result: T }) => void = () => undefined;
  const ready = new Promise<{ tx: Transaction; result: T }>((resolve) => (started = resolve));
  const done = db
    .transaction(async (tx) => {
      started({ tx, result: await work(tx) });
      if ((await ended) === 'rollback') throw undo;
    })
    .catch((error: unknown) => {
      if (error !== undo) throw error;
    });
  const { tx, result } = await Promise.race([
    ready,
    done.then(() => Promise.reject(new Error('the transaction ended early'))),
  ]);
  const finish = (how: 'commit' | 'rollback') => {
    stillOpen.delete(rollback);
    end(how);
    return done;
  };
  const rollback = () => finish('rollback');
  stillOpen.add(rollback);
  return { tx, result, commit: () => finish('commit'), rollback };
}

/** Until `count` sessions of this database wait for a lock, so that they really overlap. */
export async function untilWaiting(pool: pg.Pool, count = 1): Promise<void> {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const { rows } = await pool.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if ((rows[0]?.waiting ?? 0) >= count) return;
    if (Date.now() > deadline) throw new Error(`fewer than ${count} sessions wait for a lock`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Until a session waits for a lock that the transaction `holder` has: this one, not an older wait. */
export async function untilBlockedBy(pool: pg.Pool, holder: Transaction): Promise<void> {
  const { rows } = await holder.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
  const deadline = Date.now() + 4_000;
  for (;;) {
    const blocked = await pool.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE datname = current_database() AND $1::int = ANY (pg_blocking_pids(pid))`,
      [rows[0]?.pid],
    );
    if (blocked.rows.length > 0) return;
    if (Date.now() > deadline) throw new Error('nobody waits for this transaction');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
