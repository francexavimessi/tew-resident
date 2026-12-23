import { inArray, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Queryable } from '../../db/client';
import { jobHeartbeats } from '../../db/schema';

/**
 * Whether a worker does its work (AC-28, R4), from what it writes to `job_heartbeats`:
 *   ok        every watched job worked within the last 5 minutes
 *   starting  one has never worked yet, and the worker or this API started less than 5 minutes ago,
 *             so a first deployment is not rolled back before the worker had its turn
 *   stale     anything else: no worker runs, or a job keeps failing
 */
export type JobsStatus = 'ok' | 'starting' | 'stale';

/** The jobs nobody can do without for long. The others are checked in the log. */
export const WATCHED_JOBS = ['hold-sweep', 'notification-dispatch'] as const;

export const JOBS_LIMIT_MS = 5 * 60_000;

/** `apiUptimeMs`: how long ago this API started. */
export async function readJobsStatus(db: Queryable, apiUptimeMs: number): Promise<JobsStatus> {
  const since = sql`${currentTime} - make_interval(secs => ${JOBS_LIMIT_MS / 1000})`;
  const rows = await db
    .select({
      name: jobHeartbeats.name,
      hasWorked: sql<boolean>`${jobHeartbeats.lastOkAt} IS NOT NULL`,
      isRecent: sql<boolean>`coalesce(${jobHeartbeats.lastOkAt} >= ${since}, false)`,
      workerIsNew: sql<boolean>`coalesce(${jobHeartbeats.startedAt} > ${since}, false)`,
    })
    .from(jobHeartbeats)
    .where(inArray(jobHeartbeats.name, [...WATCHED_JOBS]));
  const apiIsNew = apiUptimeMs < JOBS_LIMIT_MS;

  const statuses = WATCHED_JOBS.map((name): JobsStatus => {
    const beat = rows.find((row) => row.name === name);
    if (beat?.isRecent) return 'ok';
    if (!beat?.hasWorked && (apiIsNew || beat?.workerIsNew)) return 'starting';
    return 'stale';
  });
  return (['stale', 'starting'] as const).find((status) => statuses.includes(status)) ?? 'ok';
}
