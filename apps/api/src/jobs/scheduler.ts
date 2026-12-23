import type { Logger } from 'pino';

import type { Database } from '../db/client';
import { createOutboxLoop } from '../modules/notifications/loop';
import { recordRun, recordStart } from './heartbeats';
import type { Job, LockedJob, OutboxJob } from './job';
import { runJob } from './run-job';

/** How often a daily job is asked whether it is time. */
const DAILY_CHECK_MS = 60_000;
/** Between attempts to reach the database when the worker starts. */
const START_RETRY_MS = 5_000;

export interface SchedulerOptions {
  db: Database;
  jobs: readonly Job[];
  /** For LISTEN, which needs a connection of its own. */
  databaseUrl: string;
  log: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  /** Tests wait less. Resolves after `ms`, or at once when `signal` is aborted. */
  pause?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Scheduler {
  /** Resolves once the start is recorded and the jobs run, or when it is stopped before that. */
  start(): Promise<void>;
  /**
   * Starts nothing more and waits for what is running: a long job ends after its current step.
   * Returns false if that took longer than `timeoutMs`.
   */
  stop(timeoutMs: number): Promise<boolean>;
}

function pauseFor(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end);
  });
}

/**
 * Runs every job by its schedule, each in a loop of its own: a job that takes long, or fails, does
 * not delay the others, and nothing that goes wrong in one ends the process. The pauses are
 * measured by timers, so changing the clock moves only the daily jobs. Several schedulers can run
 * at once, see run-job.ts.
 */
export function createScheduler({
  db,
  jobs,
  databaseUrl,
  log,
  pause = pauseFor,
}: SchedulerOptions): Scheduler {
  const stopping = new AbortController();
  const { signal } = stopping;
  const loops: Promise<void>[] = [];
  let starting: Promise<void> | undefined;

  async function attempt(job: LockedJob): Promise<void> {
    try {
      const started = performance.now();
      const run = await runJob(db, job, { signal, log, ifDue: true, record: true });
      if (run.status === 'busy' || run.status === 'not-due') return;
      const { details } = run.outcome;
      const didSomething = Object.values(details).some((value) => value !== 0);
      // A sweep that found nothing is not news every minute.
      const level = job.schedule.kind === 'daily' || didSomething ? 'info' : 'debug';
      log[level](
        { job: job.name, durationMs: Math.round(performance.now() - started), details },
        run.status === 'done' ? 'job done' : 'job interrupted: the rest is for the next run',
      );
    } catch (error) {
      log.error({ err: error, job: job.name }, 'job failed');
    }
  }

  /** Returns its first attempt; the loop goes on until `stop`. */
  function repeat(job: LockedJob, ms: number, jitterMs: number): Promise<void> {
    const first = attempt(job);
    const loop = async () => {
      await first;
      while (!signal.aborted) {
        await pause(ms + Math.random() * jitterMs, signal);
        if (!signal.aborted) await attempt(job);
      }
    };
    loops.push(loop());
    return first;
  }

  function sendNotifications({ name, dispatcher }: OutboxJob): void {
    const beat = async (result: Parameters<typeof recordRun>[2]) => {
      try {
        await recordRun(db, name, result);
      } catch (error) {
        log.warn({ err: error, job: name }, 'the heartbeat was not saved');
      }
    };
    const loop = createOutboxLoop({
      databaseUrl,
      dispatcher,
      log,
      onCycle: (cycle) =>
        beat(cycle.ok ? { ok: true, details: { ...cycle.summary } } : { ok: false }),
      onProgress: () => beat({ ok: true, details: {} }),
    });
    loop.start();
    const untilStopped = new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve());
    });
    loops.push(untilStopped.then(() => loop.stop()));
  }

  async function begin(): Promise<void> {
    while (!signal.aborted) {
      try {
        await recordStart(
          db,
          jobs.map(({ name }) => name),
        );
        break;
      } catch (error) {
        log.error({ err: error }, 'the worker cannot use the database; trying again soon');
        await pause(START_RETRY_MS, signal);
      }
    }
    if (signal.aborted) return;

    const sweeps: Promise<void>[] = [];
    for (const job of jobs) {
      if ('dispatcher' in job) sendNotifications(job);
      else if (job.schedule.kind === 'every') {
        sweeps.push(repeat(job, job.schedule.ms, job.schedule.jitterMs));
      }
    }
    // After a time without a worker the sweeps have to catch up before the invariants hold again.
    const swept = Promise.all(sweeps);
    for (const job of jobs) {
      if ('dispatcher' in job || job.schedule.kind !== 'daily') continue;
      loops.push(
        swept.then(async () => {
          while (!signal.aborted) {
            await attempt(job);
            await pause(DAILY_CHECK_MS, signal);
          }
        }),
      );
    }
  }

  return {
    start: () => (starting ??= begin()),
    async stop(timeoutMs) {
      stopping.abort();
      const finished = Promise.resolve(starting)
        .then(() => Promise.all(loops))
        .then(() => true);
      const timeout = new AbortController();
      const inTime = await Promise.race([
        finished,
        pauseFor(timeoutMs, timeout.signal).then(() => false),
      ]);
      timeout.abort();
      return inTime;
    },
  };
}
