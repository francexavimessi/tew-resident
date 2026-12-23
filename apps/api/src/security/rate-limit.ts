import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../db/client';
import { rateEvents } from '../db/schema';
import { DomainError } from '../http/errors';
import { clientNetwork } from './ip';
import { hmacHex } from './tokens';

/**
 * Rate limits over a sliding window, counted in `rate_events` so that every process agrees (plan
 * A1, R7). A refused attempt is not counted: whoever is locked out can try again when the oldest
 * counted event is a full window old, however often they tried in between.
 */
export interface RateLimit {
  kind: (typeof rateEvents.$inferInsert)['kind'];
  /** From createRateKeys. */
  key: string;
  /** Events allowed within any `windowMinutes`. */
  max: number;
  windowMinutes: number;
}

export interface RateKeys {
  /** `email` must be normalized (shared/email.ts). */
  email(email: string): string;
  /** An IPv6 address counts with its whole /64 network. */
  ip(address: string): string;
}

/** Keys are HMACs, so the table does not tell which emails or addresses it is about. */
export function createRateKeys(hmacKey: string): RateKeys {
  return {
    email: (email) => hmacHex(hmacKey, 'rate:email', email),
    ip: (address) => hmacHex(hmacKey, 'rate:ip', clientNetwork(address)),
  };
}

/**
 * Counts one event against each limit, or throws RATE_LIMITED (with `retryAfter`) and counts none
 * if any of them is used up. Attempts with the same key wait for each other until `tx` ends, so
 * parallel ones cannot slip through together: keep the transaction short, and call this first in it.
 *
 * To count failures only, take the event before the attempt, in a transaction of its own, and
 * release it (releaseRateEvents) when the attempt succeeds.
 *
 * @returns the ids of the counted events.
 */
export async function takeRateLimits(
  tx: Transaction,
  limits: readonly RateLimit[],
): Promise<string[]> {
  // One fixed order for everyone, so two attempts that share two keys cannot deadlock.
  const locks = limits.map(({ kind, key }) => `rate:${kind}:${key}`).sort();
  for (const lock of locks) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  }

  let retryAfter = 0;
  for (const { kind, key, max, windowMinutes } of limits) {
    // The event that has to leave the window before there is room for another.
    const window = sql`make_interval(mins => ${windowMinutes})`;
    const [blocking] = await tx
      .select({
        seconds: sql<number>`
          ceil(extract(epoch FROM ${rateEvents.createdAt} + ${window} - now()))::int`,
      })
      .from(rateEvents)
      .where(
        and(
          eq(rateEvents.kind, kind),
          eq(rateEvents.keyHmac, key),
          sql`${rateEvents.createdAt} > now() - ${window}`,
        ),
      )
      .orderBy(desc(rateEvents.createdAt))
      .offset(max - 1)
      .limit(1);
    if (blocking) retryAfter = Math.max(retryAfter, blocking.seconds, 1);
  }
  if (retryAfter > 0) {
    throw new DomainError('RATE_LIMITED', 'ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่', {
      retryAfter,
    });
  }

  const taken = await tx
    .insert(rateEvents)
    .values(limits.map(({ kind, key }) => ({ kind, keyHmac: key })))
    .returning({ id: rateEvents.id });
  return taken.map(({ id }) => id);
}

/** Gives back events that turned out not to count. */
export async function releaseRateEvents(db: Queryable, ids: readonly string[]): Promise<void> {
  await db.delete(rateEvents).where(inArray(rateEvents.id, [...ids]));
}

/**
 * Counts an attempt before `work` that costs a lot, so that it is refused first. It stays counted
 * when `work` refuses it, but not when it ends in a fault or finds the server busy (5xx).
 */
export async function countAttempt<T>(
  db: Database,
  take: () => Promise<readonly string[]>,
  work: () => Promise<T>,
): Promise<T> {
  const events = await take();
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof DomainError) || error.status >= 500) {
      // If this fails too, the attempt stays counted. What went wrong first is what is reported.
      await releaseRateEvents(db, events).catch(() => undefined);
    }
    throw error;
  }
}
