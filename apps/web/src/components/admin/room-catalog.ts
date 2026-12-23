import type { AdminFloorItem } from '@tew-resident/shared/schemas/floors';
import type { amenitySchema, roomTagSchema } from '@tew-resident/shared/schemas/catalog';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import type { AdminFloorPlan } from '@tew-resident/shared/schemas/rooms';
import type { z } from 'zod';

/** What a room can be given. Holds archived types and tags too, for the rooms that have them. */
export interface RoomCatalog {
  roomTypes: readonly RoomType[];
  tags: readonly z.output<typeof roomTagSchema>[];
  amenities: readonly z.output<typeof amenitySchema>[];
}

export type FloorItem = AdminFloorItem;

export const hasRoomTypes = ({ roomTypes }: RoomCatalog): boolean =>
  roomTypes.some(({ archived }) => !archived);

interface Option {
  value: string;
  label: string;
}

/** What is on offer, and what is chosen already even if it is no longer offered. */
function optionsOf(
  items: readonly { id: string; archived: boolean; label: string }[],
  chosen: readonly string[],
): Option[] {
  return items
    .filter(({ id, archived }) => !archived || chosen.includes(id))
    .map(({ id, archived, label }) => ({
      value: id,
      label: archived ? `${label} (เลิกใช้แล้ว)` : label,
    }));
}

export const typeOptions = ({ roomTypes }: RoomCatalog, chosen: readonly string[]): Option[] =>
  optionsOf(
    roomTypes.map(({ name, ...type }) => ({ ...type, label: name })),
    chosen,
  );
export const tagOptions = ({ tags }: RoomCatalog, chosen: readonly string[]): Option[] =>
  optionsOf(tags, chosen);
export const amenityOptions = ({ amenities }: RoomCatalog): Option[] =>
  amenities.map(({ id, label }) => ({ value: id, label }));

/** The rooms of the plan with one of these numbers, in any letter case (AC-18). */
export function roomsNumbered({ floors }: AdminFloorPlan, numbers: readonly string[]) {
  const wanted = new Set(numbers.map((number) => number.toLowerCase()));
  return floors
    .flatMap(({ rooms }) => rooms)
    .filter(({ number }) => wanted.has(number.toLowerCase()));
}
