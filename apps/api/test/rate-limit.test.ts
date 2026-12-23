import { asc, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { rateEvents } from '../src/db/schema';
import { DomainError } from '../src/http/errors';
import {
  countAttempt,
  createRateKeys,
  type RateLimit,
  releaseRateEvents,
  takeRateLimits,
} from '../src/security/rate-limit';
import { useTestDb } from './db';
import { TEST_HMAC_KEY } from './mail-capture';

const t = useTestDb();
const keys = createRateKeys(TEST_HMAC_KEY);

const limit = (overrides: Partial<RateLimit> = {}): RateLimit => ({
  kind: 'LOGIN_FAIL',
  key: keys.email('a@example.test'),
  max: 3,
  windowMinutes: 15,
  ...overrides,
});

const take = (...limits: RateLimit[]) => t.db.transaction((tx) => takeRateLimits(tx, limits));

async function refusal(action: Promise<unknown>): Promise<DomainError> {
  const error = await action.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof DomainError)) throw new Error('expected a DomainError');
  return error;
}

describe('takeRateLimits', () => {
  it('allows `max` events in the window and refuses the next with the time to wait', async () => {
    for (let i = 0; i < 3; i += 1) await take(limit());
    const error = await refusal(take(limit()));
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toMatch(/[ก-๙]/);
    expect(error.retryAfter).toBeGreaterThan(14 * 60);
    expect(error.retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it('slides: the oldest event leaves the window by itself, and refusals do not extend it', async () => {
    for (let i = 0; i < 3; i += 1) await take(limit());
    const rows = await t.db.select().from(rateEvents).orderBy(asc(rateEvents.createdAt));
    const age = (id: string | undefined, minutes: number) =>
      t.db.execute(sql`
        UPDATE rate_events SET created_at = now() - make_interval(mins => ${minutes}) WHERE id = ${id}
      `);
    await age(rows[0]?.id, 14);
    const error = await refusal(take(limit()));
    expect(error.retryAfter).toBeGreaterThan(0);
    expect(error.retryAfter).toBeLessThanOrEqual(60);

    await age(rows[0]?.id, 16);
    await take(limit());
    await refusal(take(limit()));
    expect(await t.db.$count(rateEvents)).toBe(4);
  });

  it('counts kinds and keys apart', async () => {
    for (let i = 0; i < 3; i += 1) await take(limit());
    await take(limit({ kind: 'RESET_REQUEST' }));
    await take(limit({ key: keys.email('b@example.test') }));
    await take(limit({ key: keys.ip('203.0.113.1') }));
  });

  it('records nothing when any of several limits refuses', async () => {
    const byIp = limit({ key: keys.ip('203.0.113.1'), max: 1 });
    await take(byIp);
    await refusal(take(limit(), byIp));
    expect(await t.db.$count(rateEvents)).toBe(1);
  });

  it('lets exactly `max` through when many arrive at once', async () => {
    const byIp = limit({ key: keys.ip('203.0.113.1'), max: 100 });
    const results = await Promise.allSettled(
      // Both orders of the two keys: they must not deadlock.
      Array.from({ length: 12 }, (_, i) => (i % 2 ? take(limit(), byIp) : take(byIp, limit()))),
    );
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(3);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({ code: 'RATE_LIMITED' });
      }
    }
  });

  it('releaseRateEvents gives back exactly the events of one attempt', async () => {
    await take(limit());
    const mine = await take(limit(), limit({ key: keys.ip('203.0.113.1') }));
    await releaseRateEvents(t.db, mine);
    expect(await t.db.$count(rateEvents)).toBe(1);
  });
});

it('countAttempt keeps what was refused, and gives back a fault or a busy server', async () => {
  const run = (work: () => Promise<unknown>) =>
    countAttempt(t.db, () => take(limit({ max: 9 })), work).catch((error: unknown) => error);
  const counted = () => t.db.$count(rateEvents);
  expect(await run(() => Promise.resolve('done'))).toBe('done');
  expect(await counted()).toBe(1);
  const refusal = new DomainError('UNSUPPORTED_FILE_TYPE', 'ก');
  expect(await run(() => Promise.reject(refusal))).toBe(refusal);
  expect(await counted()).toBe(2);
  for (const error of [new DomainError('SERVER_BUSY', 'ก'), new Error('disk')]) {
    expect(await run(() => Promise.reject(error))).toBe(error);
    expect(await counted()).toBe(2);
  }
});

describe('createRateKeys', () => {
  it('stores HMACs, never the email or address itself', async () => {
    await take(limit(), limit({ key: keys.ip('203.0.113.1') }));
    const rows = await t.db.select().from(rateEvents);
    expect(rows).toHaveLength(2);
    for (const { keyHmac } of rows) expect(keyHmac).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toMatch(/example\.test|203\.0\.113/);
    expect(createRateKeys('another-test-key').email('a@example.test')).not.toBe(
      keys.email('a@example.test'),
    );
  });

  it('counts an IPv6 network (/64) as one address, and IPv4 in any notation as itself', () => {
    expect(keys.ip('2001:db8:1:2::1')).toBe(keys.ip('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    expect(keys.ip('2001:db8:1:2::1')).not.toBe(keys.ip('2001:db8:1:3::1'));
    expect(keys.ip('::ffff:203.0.113.1')).toBe(keys.ip('203.0.113.1'));
    expect(keys.ip('203.0.113.1')).not.toBe(keys.ip('203.0.113.2'));
  });
});
