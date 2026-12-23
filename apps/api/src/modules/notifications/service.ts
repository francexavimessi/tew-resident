import type {
  NotificationsPage,
  NotificationsQuery,
} from '@tew-resident/shared/schemas/notifications';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { notifications } from '../../db/schema';
import { orNotFound } from '../../http/errors';

/** The bell of the back office (AC-32). Every query is limited to the admin who asks. */

const ownedBy = (adminId: string) => eq(notifications.recipientUserId, adminId);

export async function listNotifications(
  db: Queryable,
  adminId: string,
  { page, pageSize }: NotificationsQuery,
): Promise<NotificationsPage> {
  const [items, total] = await Promise.all([
    db
      .select({
        id: notifications.id,
        type: notifications.type,
        title: notifications.title,
        linkPath: notifications.linkPath,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(ownedBy(adminId))
      .orderBy(desc(notifications.createdAt), desc(notifications.eventId))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(notifications, ownedBy(adminId)),
  ]);
  return {
    items: items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      readAt: item.readAt?.toISOString() ?? null,
    })),
    page,
    pageSize,
    total,
  };
}

export async function countUnread(db: Queryable, adminId: string): Promise<number> {
  const [row] = await db
    .select({ unread: count() })
    .from(notifications)
    .where(and(ownedBy(adminId), isNull(notifications.readAt)));
  return row?.unread ?? 0;
}

/** 404 for another admin's. Reading again keeps the first time. */
export async function markRead(db: Queryable, adminId: string, id: string): Promise<void> {
  const [read] = await db
    .update(notifications)
    .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(eq(notifications.id, id), ownedBy(adminId)))
    .returning({ id: notifications.id });
  orNotFound(read);
}

export async function markAllRead(db: Queryable, adminId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(and(ownedBy(adminId), isNull(notifications.readAt)));
}
