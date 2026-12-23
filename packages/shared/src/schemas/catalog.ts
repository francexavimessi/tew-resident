import { z } from 'zod';

import { AMENITY_ICON_NAMES } from '../amenity-icons';
import {
  bodySchema,
  changesSchema,
  clearable,
  idSchema,
  lineSchema,
  wholeNumberSchema,
} from './fields';
import { codeSchema, restoreSchema } from './room-types';

/** Contract of the lists an admin keeps (AC-42, T19): tags, amenities, fees and nearby places. */

// Highlight tags: /api/admin/room-tags
export const newRoomTagSchema = bodySchema({ label: lineSchema(40) });
export const roomTagChangesSchema = changesSchema({
  label: lineSchema(40),
  archived: restoreSchema,
});
export const roomTagSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    /** Hidden on the site and not offered for rooms. */
    archived: z.boolean(),
    /** Rooms with this tag, archived ones too. With any, DELETE archives the tag. */
    roomCount: z.int().min(0),
  })
  .strict();

// Amenities: /api/admin/amenities
const amenityFields = {
  code: codeSchema,
  label: lineSchema(60),
  /** From amenity-icons.ts. */
  icon: z.enum(AMENITY_ICON_NAMES, { error: 'กรุณาเลือกไอคอนจากรายการ' }),
};
export const newAmenitySchema = bodySchema(amenityFields);
export const amenityChangesSchema = changesSchema(amenityFields);
export const amenitySchema = z
  .object({ id: z.uuid(), code: z.string(), label: z.string(), icon: z.string() })
  .strict();

// One-off move-in fees: /api/admin/move-in-fees
/** 100,000 baht. */
export const MAX_FEE_SATANG = 10_000_000;
const feeFields = {
  label: lineSchema(100),
  /** Whole baht, so a multiple of 100. */
  amountSatang: wholeNumberSchema(0, MAX_FEE_SATANG, 'สตางค์').refine(
    (satang) => satang % 100 === 0,
    'ต้องเป็นจำนวนบาทเต็ม ไม่มีสตางค์',
  ),
  /** Null: every room type. */
  roomTypeId: idSchema.nullable(),
};
export const newMoveInFeeSchema = bodySchema({
  ...feeFields,
  roomTypeId: feeFields.roomTypeId.default(null),
});
export const moveInFeeChangesSchema = changesSchema(feeFields);
export const moveInFeeSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    amountSatang: z.int().min(0),
    roomTypeId: z.uuid().nullable(),
  })
  .strict();

// Places near the dorm: /api/admin/nearby-places
/** The categories the site has an icon for; others get a map pin. */
export const NEARBY_CATEGORIES = ['transit', 'food', 'education', 'hospital', 'shopping'] as const;
const placeFields = {
  name: lineSchema(100),
  category: lineSchema(40),
  distanceM: wholeNumberSchema(0, 100_000, 'เมตร').nullable(),
  note: clearable(lineSchema(200)),
};
export const newNearbyPlaceSchema = bodySchema({
  ...placeFields,
  distanceM: placeFields.distanceM.default(null),
  note: placeFields.note.optional(),
});
export const nearbyPlaceChangesSchema = changesSchema(placeFields);
export const nearbyPlaceSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    category: z.string(),
    distanceM: z.int().nullable(),
    note: z.string().nullable(),
  })
  .strict();

export type NewRoomTag = z.output<typeof newRoomTagSchema>;
export type RoomTagChanges = z.output<typeof roomTagChangesSchema>;
export type RoomTag = z.output<typeof roomTagSchema>;
export type NewAmenity = z.output<typeof newAmenitySchema>;
export type AmenityChanges = z.output<typeof amenityChangesSchema>;
export type Amenity = z.output<typeof amenitySchema>;
export type NewMoveInFee = z.output<typeof newMoveInFeeSchema>;
export type MoveInFeeChanges = z.output<typeof moveInFeeChangesSchema>;
export type MoveInFeeItem = z.output<typeof moveInFeeSchema>;
export type NewNearbyPlace = z.output<typeof newNearbyPlaceSchema>;
export type NearbyPlaceChanges = z.output<typeof nearbyPlaceChangesSchema>;
export type NearbyPlace = z.output<typeof nearbyPlaceSchema>;
