import { sql } from 'drizzle-orm';
import { check, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { archivedAt, primaryId, sortOrder, timestamps } from './columns';
import { files } from './files';

/** Room types are a table, not an enum, because admins manage them (AC-30). */
export const roomTypes = pgTable(
  'room_types',
  {
    id: primaryId(),
    /** URL-safe slug, for example `air-24`. */
    code: text('code').notNull(),
    nameTh: text('name_th').notNull(),
    description: text('description'),
    floorPlanFileId: uuid('floor_plan_file_id').references(() => files.id, {
      onDelete: 'set null',
    }),
    /** Video or 360 tour; https only. */
    tourUrl: text('tour_url'),
    sortOrder: sortOrder(),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('room_types_code_uq').on(t.code),
    check('room_types_code_ck', sql`${t.code} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('room_types_tour_url_ck', sql`${t.tourUrl} ~ '^https://'`),
  ],
);
