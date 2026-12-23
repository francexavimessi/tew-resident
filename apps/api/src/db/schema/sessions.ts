import { check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { isSha256Hex, timestamps, timestamptz } from './columns';
import { users } from './users';

/**
 * Sessions of RESIDENT and ADMIN accounts. The id is the SHA-256 of the cookie's random token, so
 * a leaked database opens no session. Bookers have their own table (`booker_sessions`).
 */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamptz('expires_at').notNull(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    ...timestamps(),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId), check('sessions_id_ck', isSha256Hex(t.id))],
);
