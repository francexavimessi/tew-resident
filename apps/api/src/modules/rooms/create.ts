import { type SQL, sql } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { roomAmenities, rooms, roomTagAssignments } from '../../db/schema';
import { chooseAmenities } from '../catalog/choose-amenities';
import { chooseTags, chooseType } from './choices';

/**
 * The `sort_order` that puts a room between its neighbours on the floor: rooms are listed by
 * `sort_order`, then by number, and it takes that of the last room with a lower number. So 305
 * comes between 304 and 306, also on a floor that the seed has numbered 0, 1, 2, …
 */
export function placeOnFloor(floorId: string, number: string, roomId?: string): SQL<number> {
  const others = sql`FROM ${rooms} AS other WHERE other.floor_id = ${floorId}
    AND other.archived_at IS NULL AND other.id IS DISTINCT FROM ${roomId ?? null}::uuid`;
  return sql<number>`coalesce(
    (SELECT max(other.sort_order) ${others}
      AND (length(other.number), other.number) < (length(${number}), ${number})),
    (SELECT min(other.sort_order) ${others}),
    0)`;
}

type RoomValues = typeof rooms.$inferInsert;

export interface NewRooms {
  numbers: readonly string[];
  values: Omit<RoomValues, 'number' | 'sortOrder'>;
  tagIds?: readonly string[] | undefined;
  amenityIds?: readonly string[] | undefined;
}

/** Locks what the new rooms refer to, after their floor. Throws VALIDATION. */
export async function chooseForNewRooms(
  tx: Transaction,
  { roomTypeId, tagIds, amenityIds }: { roomTypeId: string } & Omit<NewRooms, 'numbers' | 'values'>,
): Promise<void> {
  await chooseType(tx, roomTypeId);
  await chooseTags(tx, tagIds ?? []);
  await chooseAmenities(tx, amenityIds ?? []);
}

/** Returns the ids. Fails on `rooms_number_active_uq` when a number is taken. */
export async function insertRooms(
  tx: Transaction,
  { numbers, values, tagIds = [], amenityIds = [] }: NewRooms,
): Promise<string[]> {
  // In one order for everybody: two lists that share numbers wait for each other only one way.
  const sorted = [...numbers].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
  const created = await tx
    .insert(rooms)
    .values(
      sorted.map((number) => ({
        ...values,
        number,
        sortOrder: placeOnFloor(values.floorId, number),
      })),
    )
    .returning({ id: rooms.id });
  const ids = created.map(({ id }) => id);
  if (tagIds.length > 0) {
    await tx
      .insert(roomTagAssignments)
      .values(ids.flatMap((roomId) => tagIds.map((tagId) => ({ roomId, tagId }))));
  }
  if (amenityIds.length > 0) {
    await tx
      .insert(roomAmenities)
      .values(ids.flatMap((roomId) => amenityIds.map((amenityId) => ({ roomId, amenityId }))));
  }
  return ids;
}
