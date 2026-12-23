import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import type { DestinationStream } from 'pino';

import { EnvError, loadEnv } from '../config/env';
import { createDb } from '../db/client';
import type { Job } from '../jobs/job';
import { createJobs } from '../jobs/registry';
import { type JobRun, runJob } from '../jobs/run-job';
import { createLogger } from '../log';
import { createNotificationDispatcher } from '../modules/notifications/runtime';
import { createLocalStorageDriver } from '../storage/local-driver';

/**
 * `jobs run <job>`: one run of a background job, now, with the same lock as the worker. If the job
 * is running elsewhere it waits for its turn, so when it exits the work is done.
 *
 * Exits 0 when the job worked, 1 when it failed, was interrupted or could not get its turn, or when
 * `invariants` found broken data, and 2 for a job that does not exist.
 */

/** Longer than a daily job normally takes. */
const WAIT_MS = 120_000;
const WAIT_STEP_MS = 500;

export interface JobsOptions {
  env?: Record<string, string | undefined>;
  /** The result. The log goes to stdout, or `logDestination`. */
  output?: NodeJS.WritableStream;
  logDestination?: DestinationStream;
  waitMs?: number;
}

export async function jobs(
  args: string[],
  { env: source, output = process.stderr, logDestination, waitMs = WAIT_MS }: JobsOptions = {},
): Promise<number> {
  const say = (text: string) => void output.write(`${text}\n`);
  let env;
  try {
    env = loadEnv(source);
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    // Names and reasons only.
    say(error.message);
    return 1;
  }

  const log = createLogger({ level: env.LOG_LEVEL, destination: logDestination });
  const connection = createDb(env.DATABASE_URL, {
    applicationName: 'tew-resident-jobs',
    onIdleError: () => undefined,
  });
  const { db } = connection;
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  process.on('SIGTERM', stop).on('SIGINT', stop);
  try {
    const storage = createLocalStorageDriver(path.resolve(env.UPLOADS_DIR));
    const dispatcher = createNotificationDispatcher(env, { db, log });
    const all = createJobs({ db, storage, dispatcher, log });
    const [action, command, ...rest] = args;
    const job = all.find((known) => known.command === command);
    if (action !== 'run' || !job || rest.length > 0) {
      say(`Usage: jobs run <${all.map((known) => known.command).join('|')}>`);
      return 2;
    }

    const run = await runInTurn(job);
    if (run.status === 'busy') {
      say(`${job.command}: still running in another process; nothing was done`);
      return 1;
    }
    if (run.status === 'not-due') throw new Error('a run on demand is always due');
    const details = Object.entries(run.outcome.details).map(([name, value]) => `${name}=${value}`);
    const isGood = run.status === 'done' && !run.outcome.foundProblems;
    const result = run.status === 'interrupted' ? 'interrupted' : isGood ? 'ok' : 'problems found';
    say(`${job.command}: ${result} (${details.join(', ')})`);
    return isGood ? 0 : 1;
  } catch (error) {
    // The logger removes row values from database errors.
    log.error({ err: error }, 'jobs run failed');
    say('The job failed; the log has the reason.');
    return 1;
  } finally {
    process.off('SIGTERM', stop).off('SIGINT', stop);
    await connection.close();
  }

  async function runInTurn(job: Job): Promise<JobRun> {
    const { signal } = stopping;
    if ('dispatcher' in job) {
      const summary = await job.dispatcher.runOnce({ signal });
      return {
        status: signal.aborted ? 'interrupted' : 'done',
        outcome: { details: { ...summary } },
      };
    }
    const deadline = performance.now() + waitMs;
    for (;;) {
      // The heartbeats of the sweeps say that a worker is alive (/api/health); this is none.
      const record = job.schedule.kind === 'daily';
      const run = await runJob(db, job, { signal, log, record });
      if (run.status !== 'busy' || signal.aborted || performance.now() >= deadline) return run;
      await sleep(WAIT_STEP_MS);
    }
  }
}
