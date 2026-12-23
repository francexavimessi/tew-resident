import { sql } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { outboxEvents } from '../../db/schema';
import type { EVENTS, EventType } from './events';

/** The Postgres channel that wakes the dispatcher (loop.ts). */
export const OUTBOX_CHANNEL = 'outbox';

/** Ids only. Names, addresses, reasons, codes and links are loaded or created when sending. */
export type OutboxEventInput = {
  [Type in EventType]: {
    type: Type;
    entity: (typeof EVENTS)[Type]['entity'];
    /** The id of the row; null only for an event about no row. */
    entityId: Type extends 'MAIL_CAP_REACHED' ? null : string;
    /** The signed-in user who caused it; none for bookers and the system. */
    actorUserId?: string | null;
  };
}[EventType];

/**
 * Records that something happened, in the transaction of the action itself: both are saved or
 * neither is, and no channel can make the action fail (R11). Everything is sent after the commit.
 */
export async function recordEvent(tx: Transaction, event: OutboxEventInput): Promise<void> {
  const { type, entity, entityId, actorUserId = null } = event;
  await tx.insert(outboxEvents).values({ type, entity, entityId, actorUserId });
  await notifyOutbox(tx);
}

/**
 * Wakes the dispatcher when `tx` commits. Only for statements that insert into `outbox_events`
 * themselves, such as the hold sweep; `recordEvent` already does it.
 */
export async function notifyOutbox(tx: Transaction): Promise<void> {
  await tx.execute(sql`SELECT pg_notify(${OUTBOX_CHANNEL}, '')`);
}
