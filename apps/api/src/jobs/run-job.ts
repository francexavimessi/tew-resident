import { sql } from 'drizzle-orm';

import type { Database, Transaction } from '../db/client';
import { findDueSlot, recordRun } from './heartbeats';
import type { JobContext, JobOutcome, LockedJob } from './job';

export type JobRun =
  | { status: 'done'; outcome: JobOutcome }
  /** Another process is running this job. */
  | { status: 'busy' }
  /** Only with `ifDue`. */
  | { status: 'not-due' }
  /** Asked to stop: part of the work is done, the rest is for the next run. */
  | { status: 'interrupted'; outcome: JobOutcome };

export interface RunJobOptions extends Pick<JobContext, 'signal' | 'log'> {
  /** Runs a daily job only if it has not been run for its last time of day. */
  ifDue?: boolean;
  /** Whether the run counts in `job_heartbeats`. */
  record: boolean;
}

/**
 * Longer than any job takes. The connection that holds the lock runs nothing while a long job works
 * on others, which DB_TIMEOUTS would end. It still ends one day if this process hangs.
 */
const LOCK_IDLE_LIMIT = '1h';

async function tryLock(tx: Transaction, name: string): Promise<boolean> {
  const { rows } = await tx.execute<{ locked: boolean }>(
    sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`job:${name}`}, 0)) AS locked`,
  );
  return rows[0]?.locked === true;
}

/**
 * One run of a job under its lock, so of all workers and `jobs run` together one does it at a time.
 * The lock belongs to a transaction, so it is free again as soon as this process or its connection
 * is gone. The heartbeat is saved with that transaction: whoever gets the lock next sees the run.
 *
 * Throws what the job throws, after recording that it failed.
 */
export async function runJob(
  db: Database,
  job: LockedJob,
  { signal, log, ifDue = false, record }: RunJobOptions,
): Promise<JobRun> {
  try {
    return await db.transaction(async (tx): Promise<JobRun> => {
      if (!(await tryLock(tx, job.name))) return { status: 'busy' };
      let slot: Date | null = null;
      if (ifDue && job.schedule.kind === 'daily') {
        // Under the lock: the process that had it before may just have done this.
        slot = await findDueSlot(tx, job.name, job.schedule.at);
        if (!slot) return { status: 'not-due' };
      }
      await tx.execute(
        sql`SELECT set_config('idle_in_transaction_session_timeout', ${LOCK_IDLE_LIMIT}, true)`,
      );
      const outcome = await job.run({ tx, signal, log });
      if (signal.aborted) return { status: 'interrupted', outcome };
      if (record) await recordRun(tx, job.name, { ok: true, details: outcome.details, slot });
      return { status: 'done', outcome };
    });
  } catch (error) {
    if (record) {
      // The first error is the one to report, and often the reason why this fails too.
      await recordRun(db, job.name, { ok: false }).catch(() => undefined);
    }
    throw error;
  }
}
