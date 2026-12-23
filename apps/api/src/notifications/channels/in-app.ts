import { and, eq } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { notifications, users } from '../../db/schema';
import { describeForAdmin } from '../admin-message';
import { type Channel, NOT_FOUND, SENT, skipped } from './types';

/** The bell of the back office: one row for every active admin (AC-32). */
export function createInAppChannel({ db }: { db: Database }): Channel {
  return {
    name: 'in-app',
    audience: 'ADMIN',
    async deliver(event) {
      const message = await describeForAdmin(db, event);
      if (!message) return NOT_FOUND;
      const admins = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, 'ADMIN'), eq(users.isActive, true)));
      if (admins.length === 0) return skipped('there is no active admin');
      await db
        .insert(notifications)
        .values(
          admins.map(({ id }) => ({
            recipientUserId: id,
            eventId: event.id,
            type: event.type,
            title: message.title,
            linkPath: message.linkPath,
          })),
        )
        .onConflictDoNothing({ target: [notifications.eventId, notifications.recipientUserId] });
      return SENT;
    },
  };
}
