import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Logger } from 'pino';

import type { Database } from '../../db/client';
import { findPgError, stackFrames } from '../../db/errors';
import { notificationDeliveries, outboxEvents } from '../../db/schema';
import { MailError } from '../../mail/mailer';
import type { Channel, DeliveryEvent, DeliveryResult } from '../../notifications/channels/types';
import { channelsFor } from './events';

/** Waits before each retry: 1, 5, 15 minutes, 1 and 6 hours. Then the delivery is FAILED. */
const RETRY_MINUTES = [1, 5, 15, 60, 360] as const;
/** The first attempt and its retries. */
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;

/**
 * How long a claimed delivery belongs to its dispatcher. If the process dies while sending, the
 * delivery is due again after this time. Much longer than sending may take (SEND_TIMEOUT_MS).
 */
const LEASE_MINUTES = 2;

const EVENT_BATCH = 50;
/** Deliveries sent at the same time; each uses at most one database connection. */
const DELIVERY_BATCH = 5;

export interface DispatchSummary {
  /** Events turned into deliveries. */
  events: number;
  sent: number;
  skipped: number;
  /** Failed, with another attempt to come. */
  retried: number;
  /** Failed for good. */
  failed: number;
}

export interface Dispatcher {
  /**
   * Sends everything that is due and returns once nothing is. Safe to run in several processes at
   * once. `signal` stops it after the deliveries in progress. `onProgress` is called after every few
   * deliveries: a long queue takes minutes. Throws only when the database fails.
   */
  runOnce(options?: {
    signal?: AbortSignal;
    onProgress?: () => Promise<void>;
  }): Promise<DispatchSummary>;
}

interface Claim {
  id: string;
  /** 1 for the first. Identifies this claim: whoever claims the delivery next has a higher one. */
  attempt: number;
  channel: string;
  event: DeliveryEvent;
}

type Outcome = Exclude<keyof DispatchSummary, 'events'>;

/**
 * Why a delivery failed, for `last_error` and the log. Never the text of the error, which can hold
 * the recipient, a code or a link.
 */
function failureReason(error: unknown): string {
  if (error instanceof MailError) return error.message;
  const pgError = findPgError(error);
  if (pgError) return `database error ${pgError.code ?? 'unknown'}`;
  return 'unexpected error';
}

/**
 * Turns outbox events into one delivery per channel and sends them (R11).
 *
 * Delivery is at least once. A dispatcher claims a delivery (short transaction), sends without
 * holding any lock, and then records the result. If it dies between the last two steps the message
 * is sent again: a second email is better than a lost one. In-app rows are unique, so they never
 * repeat, and a repeated verification email has a new code that replaces the old one.
 */
export function createDispatcher({
  db,
  channels,
  log,
}: {
  db: Database;
  channels: readonly Channel[];
  log: Pick<Logger, 'info' | 'warn'>;
}): Dispatcher {
  /** Creates the deliveries of new events. Returns how many events it handled. */
  function expandEvents(): Promise<number> {
    return db.transaction(async (tx) => {
      const events = await tx
        .select({ id: outboxEvents.id, type: outboxEvents.type })
        .from(outboxEvents)
        .where(isNull(outboxEvents.processedAt))
        .orderBy(asc(outboxEvents.id))
        .limit(EVENT_BATCH)
        .for('update', { skipLocked: true });
      if (events.length === 0) return 0;

      const deliveries = events.flatMap(({ id, type }) =>
        channelsFor(type, channels).map(({ name }) => ({ eventId: id, channel: name })),
      );
      if (deliveries.length > 0) {
        await tx.insert(notificationDeliveries).values(deliveries).onConflictDoNothing();
      }
      const ids = events.map(({ id }) => id);
      await tx
        .update(outboxEvents)
        .set({ processedAt: sql`now()` })
        .where(inArray(outboxEvents.id, ids));
      return events.length;
    });
  }

  /**
   * Takes due deliveries, new ones before retries, so a backlog of failing emails does not delay
   * a fresh verification code. A claimed delivery is not due again until its lease ends.
   */
  async function claim(): Promise<Claim[]> {
    const due = db.$with('due').as(
      db
        .select({ id: notificationDeliveries.id })
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.status, 'PENDING'),
            // The first attempt never waits, also when the server's clock was just set back.
            or(
              eq(notificationDeliveries.attempts, 0),
              sql`${notificationDeliveries.nextAttemptAt} <= now()`,
            ),
          ),
        )
        .orderBy(asc(notificationDeliveries.attempts), asc(notificationDeliveries.nextAttemptAt))
        .limit(DELIVERY_BATCH)
        .for('update', { skipLocked: true }),
    );
    const claimed = await db
      .with(due)
      .update(notificationDeliveries)
      .set({
        attempts: sql`${notificationDeliveries.attempts} + 1`,
        nextAttemptAt: sql`now() + make_interval(mins => ${LEASE_MINUTES})`,
      })
      .from(due)
      .where(eq(notificationDeliveries.id, due.id))
      .returning({
        id: notificationDeliveries.id,
        attempt: notificationDeliveries.attempts,
        channel: notificationDeliveries.channel,
        eventId: notificationDeliveries.eventId,
      });
    if (claimed.length === 0) return [];

    const events = await db
      .select({ id: outboxEvents.id, type: outboxEvents.type, entityId: outboxEvents.entityId })
      .from(outboxEvents)
      .where(
        inArray(
          outboxEvents.id,
          claimed.map(({ eventId }) => eventId),
        ),
      );
    const byId = new Map(events.map((event) => [event.id, event]));
    return claimed.flatMap(({ eventId, ...delivery }) => {
      const event = byId.get(eventId);
      return event ? [{ ...delivery, event }] : [];
    });
  }

  /** Records the result, unless the lease ran out and someone else took the delivery over. */
  async function record(
    { id, attempt }: Claim,
    values:
      | Partial<typeof notificationDeliveries.$inferInsert>
      | { nextAttemptAt: ReturnType<typeof sql> },
  ): Promise<void> {
    await db
      .update(notificationDeliveries)
      .set(values)
      .where(
        and(
          eq(notificationDeliveries.id, id),
          eq(notificationDeliveries.attempts, attempt),
          eq(notificationDeliveries.status, 'PENDING'),
        ),
      );
  }

  async function recordFailure(delivery: Claim, reason: string, error?: unknown): Promise<Outcome> {
    const { attempt, channel, event } = delivery;
    const details = {
      deliveryId: delivery.id,
      eventId: event.id,
      eventType: event.type,
      channel,
      attempt,
      reason,
      // Where an error that nobody expected came from; its message stays out of the log.
      ...(error instanceof Error &&
        !(error instanceof MailError) && { at: stackFrames(error)[0]?.trim() }),
    };
    const retryMinutes = RETRY_MINUTES[attempt - 1];
    if (retryMinutes === undefined) {
      await record(delivery, { status: 'FAILED', lastError: reason });
      log.warn(details, 'notification failed for good');
      return 'failed';
    }
    await record(delivery, {
      lastError: reason,
      nextAttemptAt: sql`now() + make_interval(mins => ${retryMinutes})`,
    });
    log.info({ ...details, retryMinutes }, 'notification failed, will retry');
    return 'retried';
  }

  async function deliver(delivery: Claim): Promise<Outcome> {
    if (delivery.attempt > MAX_ATTEMPTS) {
      return recordFailure(delivery, 'the last attempt was interrupted');
    }
    const channel = channels.find(({ name }) => name === delivery.channel);
    let result: DeliveryResult;
    try {
      result = channel
        ? await channel.deliver(delivery.event)
        : { status: 'SKIPPED', reason: 'the channel is turned off' };
    } catch (error) {
      return recordFailure(delivery, failureReason(error), error);
    }
    await record(delivery, {
      status: result.status,
      lastError: result.status === 'SKIPPED' ? result.reason : null,
    });
    return result.status === 'SENT' ? 'sent' : 'skipped';
  }

  return {
    async runOnce({ signal, onProgress } = {}) {
      const summary: DispatchSummary = { events: 0, sent: 0, skipped: 0, retried: 0, failed: 0 };
      while (!signal?.aborted) {
        const events = await expandEvents();
        const claimed = await claim();
        summary.events += events;
        if (events === 0 && claimed.length === 0) break;

        const outcomes = await Promise.allSettled(claimed.map(deliver));
        for (const outcome of outcomes) {
          if (outcome.status === 'fulfilled') summary[outcome.value] += 1;
        }
        // Recording a result failed: the lease ends the attempt. Report it once all are done.
        const broken = outcomes.find((outcome) => outcome.status === 'rejected');
        if (broken) throw broken.reason;
        await onProgress?.();
      }
      return summary;
    },
  };
}
