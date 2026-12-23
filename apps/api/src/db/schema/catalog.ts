import { pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { archivedAt, primaryId, sortOrder, timestamps } from './columns';
import { rooms } from './rooms';
import { roomTypes } from './room-types';

/** Amenity catalog. `icon` is a lucide icon name from the allowlist in shared/amenity-icons. */
export const amenities = pgTable(
  'amenities',
  {
    id: primaryId(),
    code: text('code').notNull(),
    labelTh: text('label_th').notNull(),
    icon: text('icon').notNull(),
    sortOrder: sortOrder(),
    ...timestamps(),
  },
  (t) => [uniqueIndex('amenities_code_uq').on(t.code)],
);

/** Amenities of every room of a type. A room shows the union with its own `room_amenities`. */
export const roomTypeAmenities = pgTable(
  'room_type_amenities',
  {
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id, { onDelete: 'cascade' }),
    amenityId: uuid('amenity_id')
      .notNull()
      .references(() => amenities.id, { onDelete: 'cascade' }),
    ...timestamps(),
  },
  (t) => [primaryKey({ name: 'room_type_amenities_pk', columns: [t.roomTypeId, t.amenityId] })],
);

export const roomAmenities = pgTable(
  'room_amenities',
  {
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    amenityId: uuid('amenity_id')
      .notNull()
      .references(() => amenities.id, { onDelete: 'cascade' }),
    ...timestamps(),
  },
  (t) => [primaryKey({ name: 'room_amenities_pk', columns: [t.roomId, t.amenityId] })],
);

/** Highlight tags such as "ห้องมุม" or "วิวดี" (AC-42). */
export const roomTags = pgTable('room_tags', {
  id: primaryId(),
  labelTh: text('label_th').notNull(),
  sortOrder: sortOrder(),
  archivedAt: archivedAt(),
  ...timestamps(),
});

export const roomTagAssignments = pgTable(
  'room_tag_assignments',
  {
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => roomTags.id, { onDelete: 'cascade' }),
    ...timestamps(),
  },
  (t) => [primaryKey({ name: 'room_tag_assignments_pk', columns: [t.roomId, t.tagId] })],
);
