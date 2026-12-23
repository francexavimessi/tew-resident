import { PassThrough } from 'node:stream';

import { eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { jobs } from '../src/cli/jobs';
import { bookings, files, jobHeartbeats, outboxEvents } from '../src/db/schema';
import { useTestDb } from './db';
import { audits } from './domain';
import { createBooking, createTenancy } from './factories';
import { useJobs } from './job-client';
import { TEST_HMAC_KEY } from './mail-capture';

const t = useTestDb();
const client = useJobs(t);

async function run(args: string[], options: { waitMs?: number; env?: object } = {}) {
  let output = '';
  let logs = '';
  const stream = new PassThrough().on('data', (chunk: Buffer) => (output += chunk.toString()));
  const code = await jobs(args, {
    env: {
      DATABASE_URL: t.url,
      UPLOADS_DIR: client.uploads,
      AUTH_HMAC_KEY: TEST_HMAC_KEY,
      ...options.env,
    },
    output: stream,
    logDestination: { write: (line: string) => void (logs += line) },
    waitMs: options.waitMs,
  });
  return { code, output, logs };
}

describe('jobs run', () => {
  it('housekeeping deletes an orphan and exits 0', async () => {
    const file = await client.upload('DEPOSIT_SLIP');
    await t.db.update(files).set({ createdAt: sql`now() - interval '25 hours'` });
    const { code, output } = await run(['run', 'housekeeping']);
    expect(output).toMatch(/^housekeeping: ok \(.*files=1/);
    expect(code).toBe(0);
    expect(await t.db.$count(files, eq(files.id, file.id))).toBe(0);
    expect(await client.stored()).toEqual([]);
  });

  it('hold-sweep and dispatch: exit 0, and they do not stand in for a worker', async () => {
    const booking = await createBooking(t.db, { holdExpiresAt: sql`now() - interval '1 minute'` });
    expect((await run(['run', 'hold-sweep'])).code).toBe(0);
    const { code, output } = await run(['run', 'dispatch']);
    expect([code, output]).toEqual([0, expect.stringContaining('dispatch: ok (events=1')]);
    expect((await t.db.select().from(bookings))[0]?.status).toBe('EXPIRED');
    expect((await t.db.select().from(outboxEvents))[0]?.processedAt).not.toBeNull();
    expect(await audits(t.db, booking.id)).toHaveLength(1);
    expect(await t.db.$count(jobHeartbeats)).toBe(0);
  });

  it('verification-sweep exits 0', async () => {
    expect(await run(['run', 'verification-sweep'])).toMatchObject({ code: 0 });
  });

  it('invariants exits 0 on good data, 1 on broken data, and its log has only counts and ids', async () => {
    expect((await run(['run', 'invariants'])).code).toBe(0);
    const tenancy = await createTenancy(t.db);
    const booking = await createBooking(t.db, { roomId: tenancy.roomId });

    const { code, output, logs } = await run(['run', 'invariants']);
    expect(code).toBe(1);
    expect(output).toContain('violations=1');
    const line = logs.split('\n').find((text) => text.includes('invariant broken')) ?? '{}';
    expect(JSON.parse(line)).toMatchObject({
      level: 50,
      invariant: 'room_with_tenancy_and_active_booking',
      violations: 1,
      ids: [tenancy.roomId],
    });
    for (const text of [booking.contactEmail, booking.contactName, booking.contactPhone]) {
      expect(output + logs).not.toContain(text);
    }
  });

  it.each([[['run', 'unknown-job']], [['run']], [[]], [['stop', 'housekeeping']]])(
    '%j is no job: exit 2',
    async (args) => {
      const { code, output } = await run(args);
      expect(code).toBe(2);
      expect(output).toContain('<hold-sweep|dispatch|verification-sweep|housekeeping|invariants>');
    },
  );

  it('waits for its turn while the job runs elsewhere, and exits 1 if that takes too long', async () => {
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    let locked: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const elsewhere = t.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('job:hold-sweep', 0))`);
      locked();
      await finished;
    });
    await ready;
    expect(await run(['run', 'hold-sweep'], { waitMs: 0 })).toMatchObject({
      code: 1,
      output: expect.stringContaining('still running in another process'),
    });
    const waiting = run(['run', 'hold-sweep']);
    // Its connection is idle after the first attempt.
    await vi.waitFor(async () => {
      const { rowCount } = await t.pool.query(
        `SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
           AND application_name = 'tew-resident-jobs' AND state = 'idle'
           AND query IN ('commit', 'rollback')`,
      );
      expect(rowCount).toBe(1);
    });
    finish();
    await elsewhere;
    expect((await waiting).code).toBe(0);
  });

  it('exits 1 without a database or with a wrong environment, and shows no address', async () => {
    const url = 'postgres://cli_user:cli-secret@127.0.0.1:1/none';
    const failed = await run(['run', 'housekeeping'], { env: { DATABASE_URL: url } });
    expect(failed.code).toBe(1);
    const invalid = await run(['run', 'housekeeping'], {
      env: { DATABASE_URL: 'http://cli-secret' },
    });
    expect(invalid).toMatchObject({ code: 1, output: expect.stringContaining('DATABASE_URL') });
    expect(failed.output + failed.logs + invalid.output).not.toContain('cli-secret');
  });
});
