import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb, type DbConnection } from '../src/db/client';
import { bookings, jobHeartbeats, notifications } from '../src/db/schema';
import type { Job, JobContext, LockedJob } from '../src/jobs/job';
import { runJob } from '../src/jobs/run-job';
import { createScheduler, type Scheduler } from '../src/jobs/scheduler';
import { createLogger } from '../src/log';
import { useTestDb } from './db';
import { audits, events } from './domain';
import { createAdmin, createBooking } from './factories';
import { useJobs } from './job-client';
import { TEST_HMAC_KEY } from './mail-capture';

const t = useTestDb();
const client = useJobs(t);

const ENDED = sql`now() - interval '1 second'`;
const endedBooking = () => createBooking(t.db, { holdExpiresAt: ENDED });
const statusOf = async (id: string) =>
  (await t.db.select().from(bookings).where(eq(bookings.id, id)))[0]?.status;
async function heartbeat(name: string) {
  const [row] = await t.db.select().from(jobHeartbeats).where(eq(jobHeartbeats.name, name));
  return row;
}

describe('hold sweep (AC-14, R4)', () => {
  it('ends only holds that are over, moves updated_at and tells the booker', async () => {
    const old = sql`now() - interval '3 days'`;
    const over = await createBooking(t.db, { holdExpiresAt: ENDED, updatedAt: old });
    const open = await createBooking(t.db);
    const approved = await createBooking(t.db, { status: 'APPROVED', holdExpiresAt: ENDED });

    expect(await client.details('hold-sweep')).toEqual({ expired: 1 });

    expect(await statusOf(over.id)).toBe('EXPIRED');
    expect(await statusOf(open.id)).toBe('PENDING');
    expect(await statusOf(approved.id)).toBe('APPROVED');
    expect(await events(t.db, over.id)).toEqual(['BOOKING_EXPIRED']);
    const [row] = await t.db.select().from(bookings).where(eq(bookings.id, over.id));
    expect(Date.now() - (row?.updatedAt.getTime() ?? 0)).toBeLessThan(60_000);
    await client.notifications.runOnce();
    expect(client.notifications.mail.to(over.contactEmail)).toHaveLength(1);
  });

  it('two at the same moment end each hold once', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1) ids.push((await endedBooking()).id);
    await Promise.all([client.run('hold-sweep'), client.run('hold-sweep')]);
    for (const id of ids) {
      expect(await statusOf(id)).toBe('EXPIRED');
      expect(await audits(t.db, id)).toHaveLength(1);
      expect(await events(t.db, id)).toEqual(['BOOKING_EXPIRED']);
    }
  });
});

describe('one run under the lock', () => {
  const test = (run: LockedJob['run'], schedule?: LockedJob['schedule']): LockedJob => ({
    name: 'test-job',
    command: 'test-job',
    schedule: schedule ?? { kind: 'every', ms: 60_000, jitterMs: 0 },
    run,
  });
  const options = { signal: new AbortController().signal, log: createLogger({ level: 'silent' }) };
  /** A run that goes on until `finish`. */
  function held(schedule?: LockedJob['schedule']) {
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    const runs = vi.fn(async () => {
      started();
      await finished;
      return { details: { count: 1 } };
    });
    return { job: test(runs, schedule), runs, running, finish: () => finish() };
  }

  it('a second process does not run the job beside the first', async () => {
    const { job, runs, running, finish } = held();
    const first = runJob(t.db, job, { ...options, record: true });
    await running;
    expect(await runJob(t.db, job, { ...options, record: true })).toEqual({ status: 'busy' });
    // Another job is not in its way.
    expect((await client.run('hold-sweep')).status).toBe('done');
    finish();
    expect((await first).status).toBe('done');
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('two workers run a daily job once for its time', async () => {
    const daily = { kind: 'daily', at: '04:00' } as const;
    const { job, runs, running, finish } = held(daily);
    const run = () => runJob(t.db, job, { ...options, record: true, ifDue: true });
    const first = run();
    await running;
    expect(await run()).toEqual({ status: 'busy' });
    finish();
    await first;
    // The second one asks again a minute later.
    expect(await run()).toEqual({ status: 'not-due' });
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('a failed run changes nothing in its transaction, is recorded, and frees the lock', async () => {
    await client.run('hold-sweep');
    const lastOkAt = (await heartbeat('hold-sweep'))?.lastOkAt;
    const { id } = await endedBooking();
    const sweep = client.job('hold-sweep');
    const broken = {
      ...sweep,
      run: async (context: JobContext) => {
        await sweep.run(context);
        throw new Error('broken');
      },
    };
    await expect(runJob(t.db, broken, { ...options, record: true })).rejects.toThrow('broken');
    expect(await statusOf(id)).toBe('PENDING');
    const beat = await heartbeat('hold-sweep');
    expect(beat).toMatchObject({ lastOkAt, details: { failed: 1 } });
    expect(beat?.lastRunAt?.getTime()).toBeGreaterThan(lastOkAt?.getTime() ?? Infinity);

    expect(await client.details('hold-sweep')).toEqual({ expired: 1 });
  });

  it('a run that was asked to stop does not count as done', async () => {
    const stopping = new AbortController();
    const job = test(() => {
      stopping.abort();
      return Promise.resolve({ details: { count: 1 } });
    });
    const run = await runJob(t.db, job, { ...options, signal: stopping.signal, record: true });
    expect(run.status).toBe('interrupted');
    expect(await heartbeat('test-job')).toBeUndefined();
  });

  it('the lock is free again when the connection of its owner is gone', async () => {
    const { job, running, finish } = held();
    const first = runJob(t.db, job, { ...options, record: false }).catch(() => 'lost');
    await running;
    await t.pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_locks
       WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    );
    const second = held();
    second.finish();
    await vi.waitFor(async () =>
      expect((await runJob(t.db, second.job, { ...options, record: false })).status).toBe('done'),
    );
    finish();
    expect(await first).toBe('lost');
  });
});

describe('scheduler', () => {
  let connection: DbConnection;
  let running: Scheduler[];
  let lines: string[];
  beforeEach(() => {
    connection = createDb(t.url, { max: 15, applicationName: 'tew-resident-test-worker' });
    running = [];
    lines = [];
  });
  afterEach(async () => {
    for (const scheduler of running) await scheduler.stop(5000);
    await connection.close();
  });

  /** A scheduler whose pauses end only when the test says so, so the test is its clock. */
  function schedule(jobs: readonly Job[] = client.jobs(), db = connection.db) {
    const pauses = new Set<{ ms: number; end: () => void }>();
    const scheduler = createScheduler({
      db,
      jobs,
      databaseUrl: t.url,
      log: createLogger({
        level: 'trace',
        destination: { write: (line: string) => void lines.push(line) },
      }),
      pause: (ms, signal) =>
        new Promise((resolve) => {
          const pause = {
            ms,
            end: () => {
              pauses.delete(pause);
              resolve();
            },
          };
          pauses.add(pause);
          signal.addEventListener('abort', pause.end);
          if (signal.aborted) pause.end();
        }),
    });
    running.push(scheduler);
    return {
      scheduler,
      /** Waits until that many loops pause. */
      settled: (count: number) => vi.waitFor(() => expect(pauses.size).toBe(count)),
      /** Ends the pauses of at most `ms`. */
      pass: (ms: number) => {
        for (const pause of [...pauses]) if (pause.ms <= ms) pause.end();
      },
      pauses: () => [...pauses].map(({ ms }) => ms),
    };
  }
  /** Two sweeps and two daily jobs; the dispatcher waits by itself. */
  const LOOPS = 4;

  const job = (
    name: string,
    run: LockedJob['run'],
    each: LockedJob['schedule'] = { kind: 'every', ms: 60_000, jitterMs: 0 },
  ): LockedJob => ({ name, command: name, schedule: each, run });

  it('records the start of every job before any of them runs', async () => {
    const seen = vi.fn();
    const first = job('first', async () => {
      seen(await t.db.select().from(jobHeartbeats));
      return { details: {} };
    });
    const second = job('second', () => Promise.resolve({ details: {} }));
    await schedule([first, second]).scheduler.start();
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect(seen.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'first', startedAt: expect.any(Date), lastRunAt: null }),
        expect.objectContaining({ name: 'second', startedAt: expect.any(Date) }),
      ]),
    );
  });

  it('runs everything at the start, and the hold sweep again every minute with a new heartbeat', async () => {
    const before = await endedBooking();
    const { scheduler, settled, pass, pauses } = schedule();
    await scheduler.start();
    await settled(LOOPS);
    expect(await statusOf(before.id)).toBe('EXPIRED');
    const beats = await t.db.select().from(jobHeartbeats);
    expect(beats.map(({ name }) => name).sort()).toEqual([
      'hold-sweep',
      'housekeeping',
      'invariant-check',
      'notification-dispatch',
      'verification-sweep',
    ]);
    const quarter = pauses().filter((ms) => ms > 15 * 60_000);
    expect(quarter).toHaveLength(1);

    // As if the last run had been some time ago.
    await t.db.update(jobHeartbeats).set({ lastOkAt: sql`now() - interval '1 hour'` });
    const later = await endedBooking();
    pass(65_000);
    await vi.waitFor(async () => expect(await statusOf(later.id)).toBe('EXPIRED'));
    await vi.waitFor(async () =>
      expect(Date.now() - ((await heartbeat('hold-sweep'))?.lastOkAt?.getTime() ?? 0)).toBeLessThan(
        60_000,
      ),
    );
    // Whoever booked is told without waiting for a poll or a pause.
    await vi.waitFor(() =>
      expect(client.notifications.mail.to(later.contactEmail)).toHaveLength(1),
    );
  });

  it('keeps the last success when the worker starts again', async () => {
    await client.run('hold-sweep');
    const lastOkAt = (await heartbeat('hold-sweep'))?.lastOkAt;
    const waiting = job('hold-sweep', () => new Promise(() => undefined));
    // Its own database object: this run never ends, and its connection goes with it.
    const scheduler = schedule([waiting]);
    running.pop();
    await scheduler.scheduler.start();
    expect(await heartbeat('hold-sweep')).toMatchObject({ lastOkAt, startedAt: expect.any(Date) });
    expect(await scheduler.scheduler.stop(50)).toBe(false);
    await t.pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE application_name = 'tew-resident-test-worker' AND datname = current_database()`,
    );
    connection = createDb(t.url, { max: 1 });
  });

  it('two workers at once: every hold ends once and is announced once', async () => {
    const admin = await createAdmin(t.db);
    const booked = [await endedBooking(), await endedBooking(), await endedBooking()];
    const workers = [schedule(), schedule()];
    await Promise.all(workers.map(({ scheduler }) => scheduler.start()));
    for (const { settled } of workers) await settled(LOOPS);
    for (const { id, contactEmail } of booked) {
      await vi.waitFor(() => expect(client.notifications.mail.to(contactEmail)).toHaveLength(1));
      expect(await audits(t.db, id)).toHaveLength(1);
    }
    for (const { pass } of workers) pass(65_000);
    for (const { settled } of workers) await settled(LOOPS);
    for (const { contactEmail } of booked) {
      expect(client.notifications.mail.to(contactEmail)).toHaveLength(1);
    }
    const bell = await t.db
      .select()
      .from(notifications)
      .where(eq(notifications.recipientUserId, admin.id));
    expect(new Set(bell.map(({ eventId }) => eventId)).size).toBe(bell.length);
  });

  it('a long job and a failing job keep neither the sweep nor the emails waiting', async () => {
    let finish: () => void = () => undefined;
    const daily = { kind: 'daily', at: '04:00' } as const;
    const long = job(
      'long',
      () => new Promise((resolve) => (finish = () => resolve({ details: {} }))),
      daily,
    );
    const failing = vi.fn(() => Promise.reject(new Error('failing-job-sentinel')));
    const jobs = [
      ...client.jobs().filter(({ name }) => /^hold|^notification/.test(name)),
      job('failing', failing),
      long,
    ];
    const { scheduler, settled, pass } = schedule(jobs);
    await scheduler.start();
    // The hold sweep and the failing job pause; the long one does not come to it.
    await settled(2);
    for (let round = 2; round <= 3; round += 1) {
      const { id, contactEmail } = await endedBooking();
      pass(65_000);
      await vi.waitFor(() => expect(client.notifications.mail.to(contactEmail)).toHaveLength(1));
      expect(await statusOf(id)).toBe('EXPIRED');
      await settled(2);
      expect(failing).toHaveBeenCalledTimes(round);
    }
    expect((await heartbeat('failing'))?.lastOkAt).toBeNull();
    expect(lines.join('')).toContain('failing-job-sentinel');
    finish();
  });

  it('outlives a lost connection, also the one that listens', async () => {
    const { scheduler, settled, pass } = schedule();
    await scheduler.start();
    await settled(LOOPS);
    await t.pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE pid <> pg_backend_pid() AND datname = current_database()
         AND application_name IN ('tew-resident-test-worker', 'tew-resident-outbox')`,
    );
    const { contactEmail } = await endedBooking();
    await vi.waitFor(
      async () => {
        pass(65_000);
        await settled(LOOPS);
        expect(client.notifications.mail.to(contactEmail)).toHaveLength(1);
      },
      { timeout: 15_000 },
    );
  });

  it('waits for a database that is not there yet', async () => {
    const start = vi.fn();
    const missing = createDb('postgres://nobody:nothing@127.0.0.1:1/none', { max: 1 });
    // Fails once, then it is the test database.
    const db = new Proxy(connection.db, {
      get(target, key, receiver) {
        if (key === 'insert' && start.mock.calls.length === 0) {
          start();
          return missing.db.insert.bind(missing.db);
        }
        const value: unknown = Reflect.get(target, key, receiver);
        return value;
      },
    });
    const { scheduler, settled, pass } = schedule(client.jobs(), db);
    const started = scheduler.start();
    await settled(1);
    expect(await t.db.$count(jobHeartbeats)).toBe(0);
    pass(5000);
    await started;
    await settled(LOOPS);
    expect((await heartbeat('hold-sweep'))?.lastOkAt).not.toBeNull();
    await missing.close();
  });

  it('stop: lets the current run end, starts nothing more, and gives up after its limit', async () => {
    let finish: () => void = () => undefined;
    const runs = vi.fn(
      () =>
        new Promise<{ details: Record<string, number> }>(
          (resolve) => (finish = () => resolve({ details: { count: 1 } })),
        ),
    );
    const { scheduler } = schedule([job('slow', runs)]);
    await scheduler.start();
    await vi.waitFor(() => expect(runs).toHaveBeenCalled());
    expect(await scheduler.stop(50)).toBe(false);
    finish();
    expect(await scheduler.stop(5000)).toBe(true);
    expect(runs).toHaveBeenCalledTimes(1);
  });
});

describe('the worker process', () => {
  const API_DIR = path.resolve(import.meta.dirname, '..');
  let child: ChildProcess | undefined;
  afterEach(() => void child?.kill('SIGKILL'));

  function start(env: Record<string, string>) {
    let output = '';
    child = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: API_DIR,
      env: { PATH: process.env.PATH, ...env },
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    }
    return { child, exited: once(child, 'exit'), output: () => output };
  }

  it('does the jobs and ends with 0 on SIGTERM, without personal data in its log', async () => {
    const { id, contactEmail, contactPhone, contactName } = await endedBooking();
    const worker = start({
      DATABASE_URL: t.url,
      UPLOADS_DIR: client.uploads,
      AUTH_HMAC_KEY: TEST_HMAC_KEY,
      LOG_LEVEL: 'debug',
    });
    await vi.waitFor(
      async () => {
        expect(worker.output()).toContain('worker started');
        expect(await statusOf(id)).toBe('EXPIRED');
      },
      { timeout: 20_000, interval: 100 },
    );
    worker.child.kill('SIGTERM');
    expect(await worker.exited).toEqual([0, null]);
    expect(worker.output()).toContain('worker stopped');
    for (const text of [contactEmail, contactPhone, contactName, t.url]) {
      expect(worker.output()).not.toContain(text);
    }
    const { rowCount } = await t.pool.query(
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
         AND application_name IN ('tew-resident-worker', 'tew-resident-outbox')`,
    );
    expect(rowCount).toBe(0);
  });

  it('does not start with a wrong environment, and names only the variables', async () => {
    const worker = start({ DATABASE_URL: 'mysql://secret-host/x', NODE_ENV: 'production' });
    expect(await worker.exited).toEqual([1, null]);
    expect(worker.output()).toContain('DATABASE_URL');
    expect(worker.output()).not.toContain('secret-host');
  });
});
