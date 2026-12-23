import { z } from 'zod';

import {
  bodySchema,
  changesSchema,
  idSchema,
  lineSchema,
  switchSchema,
  wholeNumberSchema,
} from './fields';

/** Contract of `/api/admin/floors*` (AC-17, AC-30, AC-39, T25). */

const fields = {
  /** Its place in the building; basements are below 0. */
  number: wholeNumberSchema(-99, 999),
  label: lineSchema(40),
};

/** Without a label it is "ชั้น <number>". */
export const newFloorSchema = bodySchema({ ...fields, label: fields.label.optional() });
export const floorChangesSchema = changesSchema(fields);

export const floorSchema = z.object({ id: z.uuid(), number: z.int(), label: z.string() }).strict();

const CHOOSE = 'กรุณาเลือกชั้นที่ต้องการลบ';
/** POST /api/admin/floors/remove → `removalReportSchema` (rooms.ts). */
export const removeFloorsSchema = bodySchema({
  floorIds: z
    .array(idSchema, { error: CHOOSE })
    .min(1, CHOOSE)
    .max(100, 'เลือกได้ครั้งละไม่เกิน 100 ชั้น')
    .transform((ids) => [...new Set(ids)]),
  dryRun: switchSchema.default(false),
});

export type NewFloor = z.output<typeof newFloorSchema>;
export type FloorChanges = z.output<typeof floorChangesSchema>;
export type AdminFloorItem = z.output<typeof floorSchema>;
