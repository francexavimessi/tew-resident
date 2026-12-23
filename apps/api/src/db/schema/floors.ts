import { sql } from 'drizzle-orm';
import { pgTable, smallint, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { archivedAt, primaryId, timestamps } from './columns';

/** Floors are listed top to bottom by `number`. An archived floor frees its number. */
export const floors = pgTable(
  'floors',
  {
    id: primaryId(),
    number: smallint('number').notNull(),
    /** Shown to people, for example "ชั้น 6" or "ชั้น G". */
    label: text('label').notNull(),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('floors_number_active_uq')
      .on(t.number)
      .where(sql`${t.archivedAt} IS NULL`),
  ],
);
