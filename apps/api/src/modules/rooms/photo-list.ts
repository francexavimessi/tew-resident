import { roomPhotoAlt, roomTypePhotoAlt } from '@tew-resident/shared/photo-alt';
import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import { asc, eq, inArray, or } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { photos, rooms, roomTypes } from '../../db/schema';
import { mediaSrc } from '../public/gallery';

/** One room, or one room type whose photos all its rooms share. */
export type PhotoOwner = { roomId: string } | { roomTypeId: string };

/** In the order of the gallery (public/gallery.ts). */
export const photoOrder = [asc(photos.sortOrder), asc(photos.fileId)];

/** The photos of each of these owners as the back office shows them. */
export async function photosByOwner(
  db: Queryable,
  { roomIds = [], roomTypeIds = [] }: { roomIds?: string[]; roomTypeIds?: string[] },
): Promise<Map<string, AdminPhoto[]>> {
  const lists = new Map<string, AdminPhoto[]>([...roomIds, ...roomTypeIds].map((id) => [id, []]));
  if (lists.size === 0) return lists;
  const rows = await db
    .select({
      photo: photos,
      typeName: roomTypes.nameTh,
      room: { number: rooms.number, sizeSqm: rooms.sizeSqm },
    })
    .from(photos)
    .leftJoin(rooms, eq(rooms.id, photos.roomId))
    .innerJoin(
      roomTypes,
      or(eq(roomTypes.id, photos.roomTypeId), eq(roomTypes.id, rooms.roomTypeId)),
    )
    .where(
      or(
        roomIds.length > 0 ? inArray(photos.roomId, roomIds) : undefined,
        roomTypeIds.length > 0 ? inArray(photos.roomTypeId, roomTypeIds) : undefined,
      ),
    )
    .orderBy(...photoOrder);
  for (const { photo, typeName, room } of rows) {
    const { id, fileId, category, altText, caption, isCover } = photo;
    const defaultAlt = room
      ? roomPhotoAlt({ roomNumber: room.number, typeName, sizeSqm: room.sizeSqm, category })
      : roomTypePhotoAlt({ typeName, category });
    lists
      .get(photo.roomId ?? photo.roomTypeId ?? '')
      ?.push({ id, src: mediaSrc(fileId), altText, defaultAlt, caption, category, isCover });
  }
  return lists;
}

export async function photosOf(db: Queryable, owner: PhotoOwner): Promise<AdminPhoto[]> {
  const [id, which] =
    'roomId' in owner
      ? [owner.roomId, { roomIds: [owner.roomId] }]
      : [owner.roomTypeId, { roomTypeIds: [owner.roomTypeId] }];
  return (await photosByOwner(db, which)).get(id) ?? [];
}
