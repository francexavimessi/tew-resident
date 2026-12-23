import { z } from 'zod';

import { PHOTO_CATEGORIES } from '../photo-alt';
import { bodySchema, changesSchema, clearable, idSchema, lineSchema } from './fields';
import { MEDIA_SRC_PATTERN } from './public';

/**
 * Contract of the photos of a room or a room type (AC-40, T25). Every route that changes photos
 * answers with all photos of that room or type, in order.
 */

/** Of one room or one room type. */
export const MAX_PHOTOS = 20;

const fields = {
  category: z.enum(PHOTO_CATEGORIES, { error: 'กรุณาเลือกหมวดของรูปจากรายการ' }),
  /** Empty: the text made by photo-alt.ts. */
  altText: clearable(lineSchema(200)),
  caption: clearable(lineSchema(200)),
};

/** The text fields of an upload, next to `file`. */
export const newPhotoFieldsSchema = bodySchema({
  category: fields.category.default('ROOM'),
  altText: fields.altText.optional(),
  caption: fields.caption.optional(),
});

/** PATCH /api/admin/photos/:photoId */
export const photoChangesSchema = changesSchema({
  ...fields,
  /** The photo that was the cover stops being it. */
  isCover: z.literal(true, { error: 'ใช้ได้เฉพาะ true หากต้องการเปลี่ยนรูปปก ให้เลือกรูปอื่นเป็นรูปปก' }),
});

/** PUT …/photos/order: every photo, each once, in the new order. */
export const photoOrderSchema = bodySchema({
  photoIds: z
    .array(idSchema, { error: 'ลำดับรูปไม่ถูกต้อง' })
    .max(1000, 'ลำดับรูปไม่ถูกต้อง')
    .refine((ids) => new Set(ids).size === ids.length, 'มีรายการซ้ำ'),
});

/** The `:photoId` of a path. */
export const photoParamsSchema = z.object({ photoId: idSchema });

export const adminPhotoSchema = z
  .object({
    id: z.uuid(),
    src: z.string().regex(MEDIA_SRC_PATTERN),
    /** What the admin wrote, or null. */
    altText: z.string().nullable(),
    /** What the site uses while `altText` is null. */
    defaultAlt: z.string().min(1),
    caption: z.string().nullable(),
    category: z.enum(PHOTO_CATEGORIES),
    /** Exactly one photo of a list that is not empty. */
    isCover: z.boolean(),
  })
  .strict();
export const adminPhotosSchema = z.array(adminPhotoSchema);

export type NewPhotoFields = z.output<typeof newPhotoFieldsSchema>;
export type PhotoChanges = z.output<typeof photoChangesSchema>;
export type AdminPhoto = z.output<typeof adminPhotoSchema>;
