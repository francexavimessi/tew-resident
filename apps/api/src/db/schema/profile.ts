import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { primaryId, sortOrder, timestamps } from './columns';
import { files } from './files';
import { roomTypes } from './room-types';

/** Hero images of the dorm. Alt text is required (Thai). */
export const dormImages = pgTable(
  'dorm_images',
  {
    id: primaryId(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    sortOrder: sortOrder(),
    altText: text('alt_text').notNull(),
    ...timestamps(),
  },
  (t) => [check('dorm_images_alt_text_ck', sql`btrim(${t.altText}) <> ''`)],
);

/** Places near the dorm with their distance (AC-42). */
export const nearbyPlaces = pgTable(
  'nearby_places',
  {
    id: primaryId(),
    nameTh: text('name_th').notNull(),
    category: text('category').notNull(),
    distanceM: integer('distance_m'),
    note: text('note'),
    sortOrder: sortOrder(),
    ...timestamps(),
  },
  (t) => [check('nearby_places_distance_m_ck', sql`${t.distanceM} >= 0`)],
);

/**
 * One-off move-in fees (AC-42), in whole baht. `room_type_id` NULL means the fee applies to every
 * room type; a fee for a deleted room type goes with it.
 */
export const moveInFees = pgTable(
  'move_in_fees',
  {
    id: primaryId(),
    labelTh: text('label_th').notNull(),
    amountSatang: integer('amount_satang').notNull(),
    roomTypeId: uuid('room_type_id').references(() => roomTypes.id, { onDelete: 'cascade' }),
    sortOrder: sortOrder(),
    ...timestamps(),
  },
  (t) => [
    check('move_in_fees_amount_satang_ck', sql`${t.amountSatang} >= 0`),
    check('move_in_fees_amount_whole_baht_ck', sql`${t.amountSatang} % 100 = 0`),
  ],
);
