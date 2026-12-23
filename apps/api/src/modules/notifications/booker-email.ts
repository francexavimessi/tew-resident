import type { BookerEmail } from '@tew-resident/shared/schemas/contacts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { notificationDeliveries, outboxEvents } from '../../db/schema';
import type { Audience } from '../../notifications/channels/types';
import { EVENTS, type EventType } from './events';

/** The name of the channel in notifications/channels. */
const CHANNEL = 'email-booker';

const TO_BOOKERS = (Object.keys(EVENTS) as EventType[]).filter((type) => {
  const audiences: readonly Audience[] = EVENTS[type].audiences;
  return audiences.includes('BOOKER');
});

/**
 * How the latest email to the booker about an item went (R14), or null when there was none. PENDING
 * also covers an event the dispatcher has not come to. The error of a failure stays in the log.
 */
export async function latestBookerEmail(
  db: Queryable,
  entity: 'booking' | 'visit',
  entityId: string,
): Promise<BookerEmail | null> {
  const [latest] = await db
    .select({
      type: outboxEvents.type,
      status: sql<BookerEmail['status']>`coalesce(${notificationDeliveries.status}, 'PENDING')`,
      at: sql`coalesce(${notificationDeliveries.updatedAt}, ${outboxEvents.createdAt})`.mapWith(
        outboxEvents.createdAt,
      ),
    })
    .from(outboxEvents)
    .leftJoin(
      notificationDeliveries,
      and(
        eq(notificationDeliveries.eventId, outboxEvents.id),
        eq(notificationDeliveries.channel, CHANNEL),
      ),
    )
    .where(
      and(
        eq(outboxEvents.entity, entity),
        eq(outboxEvents.entityId, entityId),
        inArray(outboxEvents.type, TO_BOOKERS),
      ),
    )
    .orderBy(desc(outboxEvents.id))
    .limit(1);
  return latest ? { ...latest, at: latest.at.toISOString() } : null;
}
