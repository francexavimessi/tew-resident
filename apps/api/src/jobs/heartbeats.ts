import { eq, type SQL, sql } from 'drizzle-orm';

import { currentTime } from '../db/clock';
import type { Database, Queryable } from '../db/client';
import { jobHeartbeats } from '../db/schema';
import { dueSlot } from './daily';
import type { JobOutcome } from './job';

/** When the worker started, for each of its jobs, before any of them runs (/api/health). */
export async function recordStart(db: Database, names: readonly string[]): Promise<void> {
  await db
    .insert(jobHeartbeats)
    // Sorted: workers that start together lock the rows in the same order.
    .values([...names].sort().map((name) => ({ name, startedAt: sql`now()` })))
    .onConflictDoUpdate({
      target: jobHeartbeats.name,
      set: { startedAt: sql`now()`, updatedAt: sql`now()` },
    });
}

/**
 * How a run ended. `slot` is the time of day a daily job ran for: the run counts as not before it,
 * or a clock that steps back a little in between would make the job due a second time.
 */
export async function recordRun(
  db: Queryable,
  name: string,
  result: { ok: true; details: JobOutcome['details']; slot?: Date | null } | { ok: false },
): Promise<void> {
  const slot = result.ok ? result.slot : null;
  const at: SQL = slot
    ? sql`greatest(${currentTime}, ${slot.toISOString()}::timestamptz)`
    : currentTime;
  const values = {
    lastRunAt: at,
    details: result.ok ? result.details : { failed: 1 },
    ...(result.ok && { lastOkAt: at }),
  };
  await db
    .insert(jobHeartbeats)
    .values({ name, ...values })
    .onConflictDoUpdate({
      target: jobHeartbeats.name,
      set: { ...values, updatedAt: sql`now()` },
    });
}

/** What a daily job has to be run for now, or null (daily.ts). */
export async function findDueSlot(db: Queryable, name: string, at: string): Promise<Date | null> {
  const [row] = await db
    .select({
      now: sql`${currentTime}`.mapWith(jobHeartbeats.createdAt),
      lastRunAt: jobHeartbeats.lastRunAt,
      lastOkAt: jobHeartbeats.lastOkAt,
    })
    // One row also for a job without a heartbeat.
    .from(sql`(SELECT 1) AS one`)
    .leftJoin(jobHeartbeats, eq(jobHeartbeats.name, name));
  if (!row) throw new Error('the database gave no time');
  return dueSlot(row, at);
}
