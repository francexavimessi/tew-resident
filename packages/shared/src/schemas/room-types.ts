import { z } from 'zod';

import {
  bodySchema,
  changesSchema,
  clearable,
  httpsUrlSchema,
  idSchema,
  lineSchema,
  textSchema,
} from './fields';
import { adminPhotosSchema } from './photos';
import { mediaRefSchema } from './public';

/** Contract of `/api/admin/room-types*` (AC-30, T19). */

const CODE = 'ใช้ได้เฉพาะ a-z, 0-9 และ - เช่น air-24';
/** The code of a room type or amenity (`room_types_code_ck`). */
export const codeSchema = z
  .string({ error: CODE })
  .trim()
  .max(64, 'ต้องไม่เกิน 64 ตัวอักษร')
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, CODE);

export const amenityIdsSchema = z
  .array(idSchema, { error: 'รายการสิ่งอำนวยความสะดวกไม่ถูกต้อง' })
  .max(100, 'เลือกได้ไม่เกิน 100 รายการ')
  .transform((ids) => [...new Set(ids)]);

const RESTORE_ONLY = 'ใช้ได้เฉพาะ false เพื่อนำกลับมาใช้';
/** `archived: false` brings an archived item back. Archiving is what DELETE does. */
export const restoreSchema = z.literal(false, { error: RESTORE_ONLY });

const fields = {
  /** In the address of the filter: `/rooms?type=<code>`. */
  code: codeSchema,
  name: lineSchema(100),
  description: clearable(textSchema(2000)),
  /** A video or 360° tour. */
  tourUrl: clearable(httpsUrlSchema),
  amenityIds: amenityIdsSchema,
};

/** POST: a new type goes to the end of the list. */
export const newRoomTypeSchema = bodySchema({
  ...fields,
  description: fields.description.optional(),
  tourUrl: fields.tourUrl.optional(),
  amenityIds: fields.amenityIds.optional(),
});
/** PATCH */
export const roomTypeChangesSchema = changesSchema({ ...fields, archived: restoreSchema });

export const roomTypeSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    tourUrl: z.string().nullable(),
    amenityIds: z.array(z.uuid()),
    floorPlan: mediaRefSchema.nullable(),
    /** Shared by every room of the type (AC-40). */
    photos: adminPhotosSchema,
    /** No longer offered for new rooms or in the public filter; its rooms keep it. */
    archived: z.boolean(),
    /** Rooms with this type, archived ones too. With any, DELETE archives the type. */
    roomCount: z.int().min(0),
  })
  .strict();

export type NewRoomType = z.output<typeof newRoomTypeSchema>;
export type RoomTypeChanges = z.output<typeof roomTypeChangesSchema>;
export type RoomType = z.output<typeof roomTypeSchema>;
