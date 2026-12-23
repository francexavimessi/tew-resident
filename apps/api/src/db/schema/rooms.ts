import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { archivedAt, primaryId, sortOrder, timestamps } from './columns';
import { floors } from './floors';
import { roomTypes } from './room-types';

/**
 * Rooms. Status is never stored: it comes from `room_status_view` (R3). The only status input an
 * admin sets is `is_under_maintenance`.
 *
 * A floor or room type in use cannot be deleted (RESTRICT): rooms are removed first, and a room
 * with history is archived instead (AC-39). An archived room frees its number (AC-18).
 * Numbers are unique without case: look one up with `lower(number)`, which the index serves.
 * Rent and deposit are whole baht, so the public pages show them without rounding (AC-19).
 */
export const rooms = pgTable(
  'rooms',
  {
    id: primaryId(),
    floorId: uuid('floor_id')
      .notNull()
      .references(() => floors.id, { onDelete: 'restrict' }),
    number: varchar('number', { length: 10 }).notNull(),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id, { onDelete: 'restrict' }),
    sizeSqm: numeric('size_sqm', { precision: 5, scale: 1, mode: 'number' }).notNull(),
    monthlyRentSatang: integer('monthly_rent_satang').notNull(),
    depositSatang: integer('deposit_satang').notNull(),
    /** Overrides the room type's tour; https only. */
    tourUrl: text('tour_url'),
    /** Internal, for admins only: never in a public response (spec §2). */
    note: text('note'),
    isUnderMaintenance: boolean('is_under_maintenance').notNull().default(false),
    sortOrder: sortOrder(),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('rooms_number_active_uq')
      .on(sql`lower(${t.number})`)
      .where(sql`${t.archivedAt} IS NULL`),
    index('rooms_floor_id_idx').on(t.floorId),
    index('rooms_room_type_id_idx').on(t.roomTypeId),
    check('rooms_number_ck', sql`${t.number} ~ '^[0-9A-Za-z-]{1,10}$'`),
    check('rooms_size_sqm_ck', sql`${t.sizeSqm} > 0`),
    check('rooms_monthly_rent_satang_ck', sql`${t.monthlyRentSatang} > 0`),
    check('rooms_monthly_rent_whole_baht_ck', sql`${t.monthlyRentSatang} % 100 = 0`),
    check('rooms_deposit_satang_ck', sql`${t.depositSatang} >= 0`),
    check('rooms_deposit_whole_baht_ck', sql`${t.depositSatang} % 100 = 0`),
    check('rooms_tour_url_ck', sql`${t.tourUrl} ~ '^https://'`),
  ],
);
