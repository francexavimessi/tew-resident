import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { primaryId, timestamps, timestamptz } from './columns';
import { deliveryStatus, notificationEventType } from './enums';
import { users } from './users';

/**
 * Transactional outbox (R11): an action inserts its event in its own transaction, and the worker
 * sends it later, so a failing channel never fails the action. Events hold ids only. Contact
 * details, codes and tokens are loaded or created when a message is sent.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    type: notificationEventType('type').notNull(),
    entity: text('entity').notNull(),
    /** NULL for an event about no row, such as MAIL_CAP_REACHED. */
    entityId: uuid('entity_id'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
    /** Set once the deliveries of the event exist. */
    processedAt: timestamptz('processed_at'),
    ...timestamps(),
  },
  (t) => [
    index('outbox_events_unprocessed_idx')
      .on(t.processedAt)
      .where(sql`${t.processedAt} IS NULL`),
    // Events of one item, for example the latest email about a booking.
    index('outbox_events_entity_idx').on(t.entity, t.entityId),
  ],
);

/** One event on one channel, with its retries. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: primaryId(),
    eventId: bigint('event_id', { mode: 'number' })
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'cascade' }),
    /** Text, not an enum: a channel such as `line-messaging` is added in code only (T16). */
    channel: text('channel').notNull(),
    status: deliveryStatus('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    /** When a PENDING delivery is due. */
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    /** Without personal data: SMTP servers can repeat the recipient in their replies. */
    lastError: text('last_error'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('notification_deliveries_event_channel_uq').on(t.eventId, t.channel),
    // The dispatcher polls for due deliveries every few seconds.
    index('notification_deliveries_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'PENDING'`),
    check('notification_deliveries_attempts_ck', sql`${t.attempts} >= 0`),
  ],
);

/** The bell of the back office: one row per admin and event (AC-32). */
export const notifications = pgTable(
  'notifications',
  {
    id: primaryId(),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventId: bigint('event_id', { mode: 'number' })
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'restrict' }),
    type: notificationEventType('type').notNull(),
    title: text('title').notNull(),
    linkPath: text('link_path').notNull(),
    readAt: timestamptz('read_at'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('notifications_event_recipient_uq').on(t.eventId, t.recipientUserId),
    index('notifications_recipient_read_at_idx').on(t.recipientUserId, t.readAt),
  ],
);
