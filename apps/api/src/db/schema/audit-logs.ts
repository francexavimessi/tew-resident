import { jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { primaryId, timestamps } from './columns';
import { actorKind } from './enums';
import { users } from './users';

/** Who did what to which row. Never holds personal data: ids, statuses and setting names only. */
export const auditLogs = pgTable('audit_logs', {
  id: primaryId(),
  actorKind: actorKind('actor_kind').notNull(),
  /** NULL when the actor is a booker (no account) or the system. */
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  /** NULL for an entity without a uuid, such as the settings row. */
  entityId: uuid('entity_id'),
  data: jsonb('data').$type<Record<string, unknown>>(),
  ...timestamps(),
});
