import { MAX_ALTERNATIVE_ROOMS } from '@tew-resident/shared/schemas/verification';
import type { PublicRoomCard } from '@tew-resident/shared/schemas/public';
import { eq } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { rooms, roomTypes } from '../../db/schema';
import { listRoomSuggestions } from '../public/read-model';

/**
 * Rooms to book instead of `roomId` (AC-9): only AVAILABLE ones, those of the same type first. For
 * a room that does not exist (null: an unknown number), any available ones.
 */
export async function findAlternatives(
  db: Queryable,
  roomId: string | null,
): Promise<PublicRoomCard[]> {
  if (roomId === null) return listRoomSuggestions(db, { limit: MAX_ALTERNATIVE_ROOMS });
  const [wanted] = await db
    .select({ exclude: rooms.number, type: roomTypes.code })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .where(eq(rooms.id, roomId));
  return listRoomSuggestions(db, { limit: MAX_ALTERNATIVE_ROOMS, ...wanted });
}
