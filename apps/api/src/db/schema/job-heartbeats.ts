import { jsonb, pgTable, text } from 'drizzle-orm/pg-core';

import { timestamps, timestamptz } from './columns';

/** One row per background job. `/api/health` decides ok, starting or stale from it (T24). */
export const jobHeartbeats = pgTable('job_heartbeats', {
  name: text('name').primaryKey(),
  /** When the worker that runs the job started. */
  startedAt: timestamptz('started_at'),
  lastRunAt: timestamptz('last_run_at'),
  lastOkAt: timestamptz('last_ok_at'),
  details: jsonb('details').$type<Record<string, unknown>>(),
  ...timestamps(),
});
