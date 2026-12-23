import type { Logger } from 'pino';

import type { Transaction } from '../db/client';
import type { Dispatcher } from '../modules/notifications/dispatcher';

/**
 * A background job: what the worker's scheduler and `jobs run <command>` both run (registry.ts).
 * Every job may run at any moment, more than once and beside itself: each step is safe to repeat.
 */
export type Job = LockedJob | OutboxJob;

interface Named {
  /** Names the row in `job_heartbeats`, and the lock. */
  name: string;
  /** In `jobs run <command>`. */
  command: string;
}

/** One process at a time runs it (run-job.ts). */
export interface LockedJob extends Named {
  schedule:
    | /** Now, and again this long after each run, plus a random part so instances drift apart. */
      { kind: 'every'; ms: number; jitterMs: number }
      /** Once a day at `HH:MM` in Asia/Bangkok, or as soon as possible after a missed time (daily.ts). */
    | { kind: 'daily'; at: string };
  run(context: JobContext): Promise<JobOutcome>;
}

/**
 * Sends what is due whenever an event is committed, and every few seconds (notifications/loop.ts).
 * It has no lock: every delivery is claimed by itself, so several dispatchers share the work and
 * never send one twice.
 */
export interface OutboxJob extends Named {
  dispatcher: Dispatcher;
}

export interface JobContext {
  /**
   * The transaction that holds the job's lock. Short jobs work in it. Long ones leave it alone and
   * use transactions of their own, so what they did stays done if they fail half way.
   */
  tx: Transaction;
  /** Aborted when the process is asked to stop: finish the current step and return. */
  signal: AbortSignal;
  log: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
}

export interface JobOutcome {
  /** For the log, the heartbeat and the terminal: counts and fixed words, never data of a row. */
  details: Record<string, number | string>;
  /** The job worked and found something wrong with the data: `jobs run` exits 1. */
  foundProblems?: boolean;
}
