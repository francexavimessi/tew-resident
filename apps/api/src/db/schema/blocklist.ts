import { sql } from 'drizzle-orm';
import { pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { primaryId, timestamps, timestamptz } from './columns';
import { blockKind } from './enums';
import { users } from './users';

/**
 * Blocked emails and phone numbers (AC-53). Unblocking sets `removed_at`; rows are never deleted,
 * so the history stays and the same value can be blocked again.
 */
export const blocklistEntries = pgTable(
  'blocklist_entries',
  {
    id: primaryId(),
    kind: blockKind('kind').notNull(),
    /** Personal data: the email or phone number, normalized like contact details. */
    value: text('value').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    removedBy: uuid('removed_by').references(() => users.id, { onDelete: 'restrict' }),
    removedAt: timestamptz('removed_at'),
    removeReason: text('remove_reason'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('blocklist_entries_active_uq')
      .on(t.kind, t.value)
      .where(sql`${t.removedAt} IS NULL`),
  ],
);
