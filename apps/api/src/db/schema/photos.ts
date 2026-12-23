import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { primaryId, sortOrder, timestamps } from './columns';
import { photoCategory } from './enums';
import { files } from './files';
import { rooms } from './rooms';
import { roomTypes } from './room-types';

/**
 * Photos of a room or of a room type (exactly one of the two). They go with their room or room
 * type (CASCADE, AC-40); the media files are removed by the app after commit (R13).
 * A room or room type has at most one cover.
 */
export const photos = pgTable(
  'photos',
  {
    id: primaryId(),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }),
    roomTypeId: uuid('room_type_id').references(() => roomTypes.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    category: photoCategory('category').notNull().default('ROOM'),
    isCover: boolean('is_cover').notNull().default(false),
    sortOrder: sortOrder(),
    /** Thai. NULL means the app generates one, for example "ห้อง 301 แอร์ 24 ตร.ม.". */
    altText: text('alt_text'),
    caption: text('caption'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('photos_file_uq').on(t.fileId),
    index('photos_room_id_idx').on(t.roomId),
    index('photos_room_type_id_idx').on(t.roomTypeId),
    check('photos_target_ck', sql`num_nonnulls(${t.roomId}, ${t.roomTypeId}) = 1`),
    uniqueIndex('photos_room_cover_uq')
      .on(t.roomId)
      .where(sql`${t.isCover}`),
    uniqueIndex('photos_room_type_cover_uq')
      .on(t.roomTypeId)
      .where(sql`${t.isCover}`),
  ],
);
