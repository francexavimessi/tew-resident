import { z } from 'zod';

import { ROOM_NUMBER_PATTERN } from '../room-numbering';
import { ROOM_STATUSES } from '../room-status';
import {
  bodySchema,
  changesSchema,
  clearable,
  httpsUrlSchema,
  idSchema,
  switchSchema,
  textSchema,
  wholeBahtSchema,
} from './fields';
import { floorSchema } from './floors';
import { adminPhotosSchema } from './photos';
import { publicFloorSchema, publicRoomCardSchema, publicRoomsSchema } from './public';
import { amenityIdsSchema } from './room-types';

/** Contract of `/api/admin/rooms*` and `/api/admin/floor-plan` (AC-17, AC-18, AC-30, AC-39, T25). */

/**
 * A million baht, for the rent and for the deposit: with every fee added, the move-in total still
 * fits an integer column.
 */
export const MAX_ROOM_PRICE_SATANG = 100_000_000;
export const MAX_SIZE_SQM = 9999.9;
export const MAX_ROOMS_PER_REMOVAL = 200;

const NUMBER = 'เลขห้องใช้ได้เฉพาะ A-Z, 0-9 และ - ไม่เกิน 10 ตัว เช่น 301 หรือ A101';
const SIZE = `ขนาดห้องต้องเป็นตัวเลข 0.1–${MAX_SIZE_SQM.toLocaleString('en-US')} ตร.ม. ทศนิยมไม่เกิน 1 ตำแหน่ง`;

/** What the rooms of one "create many" have in common. */
const shared = {
  roomTypeId: idSchema,
  sizeSqm: z
    .number({ error: SIZE })
    .min(0.1, SIZE)
    .max(MAX_SIZE_SQM, SIZE)
    .refine((size) => Number(size.toFixed(1)) === size, SIZE),
  /** Whole baht. A change is for new bookings only: those already made keep their price. */
  rentSatang: wholeBahtSchema(100, MAX_ROOM_PRICE_SATANG),
  depositSatang: wholeBahtSchema(0, MAX_ROOM_PRICE_SATANG),
  tagIds: z
    .array(idSchema, { error: 'รายการแท็กไม่ถูกต้อง' })
    .max(100, 'เลือกได้ไม่เกิน 100 รายการ')
    .transform((ids) => [...new Set(ids)]),
  /** On top of those of the type. */
  amenityIds: amenityIdsSchema,
};

const fields = {
  ...shared,
  floorId: idSchema,
  number: z.string({ error: NUMBER }).trim().regex(ROOM_NUMBER_PATTERN, NUMBER),
  /** Used instead of the tour of the type. */
  tourUrl: clearable(httpsUrlSchema),
  /** For admins only. */
  note: clearable(textSchema(2000)),
};

/** POST /api/admin/rooms */
export const newRoomSchema = bodySchema({
  ...fields,
  tourUrl: fields.tourUrl.optional(),
  note: fields.note.optional(),
  tagIds: fields.tagIds.optional(),
  amenityIds: fields.amenityIds.optional(),
});
/** PATCH /api/admin/rooms/:id. `tagIds` and `amenityIds` replace the whole selection. */
export const roomChangesSchema = changesSchema(fields);

/** PUT /api/admin/rooms/:id/maintenance */
export const maintenanceSchema = bodySchema({ on: switchSchema });

const wholeNumber = z.number({ error: 'กรุณากรอกตัวเลข' });
const pattern = z.string({ error: 'รูปแบบเลขห้องไม่ถูกต้อง' }).trim().max(50, 'ต้องไม่เกิน 50 ตัวอักษร');
/**
 * POST /api/admin/floors/:id/rooms/generate: rooms `from` to `to` of the floor, numbered by
 * room-numbering.ts, which also checks the pattern.
 */
export const generateRoomsSchema = bodySchema({
  from: wholeNumber,
  to: wholeNumber,
  template: pattern.optional(),
  prefix: pattern.optional(),
  suffix: pattern.optional(),
  ...shared,
  tagIds: shared.tagIds.optional(),
  amenityIds: shared.amenityIds.optional(),
  /** Checks everything and creates nothing. */
  dryRun: switchSchema.default(false),
});

export const generatedRoomsSchema = z
  .object({
    dryRun: z.boolean(),
    /** Created, or with `dryRun` to be created. */
    numbers: z.array(z.string()),
    /** Rooms that have one of the numbers. With any, nothing is created (409). */
    taken: z.array(z.string()),
    /** Archived rooms that had one of the numbers: they could not be restored any more. */
    archived: z.array(z.string()),
  })
  .strict();

/** GET, POST and PATCH: one room, as it is saved now. */
export const adminRoomSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    floor: floorSchema,
    roomType: z.object({ id: z.uuid(), name: z.string(), archived: z.boolean() }).strict(),
    sizeSqm: z.number().positive(),
    rentSatang: z.int().min(0),
    depositSatang: z.int().min(0),
    tourUrl: z.string().nullable(),
    note: z.string().nullable(),
    /** At this moment; null for an archived room. */
    status: z.enum(ROOM_STATUSES).nullable(),
    archivedAt: z.iso.datetime().nullable(),
    /** Archived tags too, which the site does not show. */
    tagIds: z.array(z.uuid()),
    /** The room's own. */
    amenityIds: z.array(z.uuid()),
    /** The room's own. Without any, the site shows those of the type. */
    photos: adminPhotosSchema,
  })
  .strict();

const CHOOSE = 'กรุณาเลือกห้องที่ต้องการลบ';
/** POST /api/admin/rooms/remove */
export const removeRoomsSchema = bodySchema({
  roomIds: z
    .array(idSchema, { error: CHOOSE })
    .min(1, CHOOSE)
    .max(MAX_ROOMS_PER_REMOVAL, `เลือกได้ครั้งละไม่เกิน ${MAX_ROOMS_PER_REMOVAL} ห้อง`)
    .transform((ids) => [...new Set(ids)]),
  /** Only tells what would happen. */
  dryRun: switchSchema.default(false),
});

/** Why a room cannot be removed. */
export const ROOM_BLOCKERS = ['PENDING_BOOKING', 'APPROVED_BOOKING', 'ACTIVE_TENANCY'] as const;
export type RoomBlocker = (typeof ROOM_BLOCKERS)[number];
export const ROOM_BLOCKER_TH: Readonly<Record<RoomBlocker, string>> = {
  PENDING_BOOKING: 'มีการจองที่รออนุมัติ',
  APPROVED_BOOKING: 'มีการจองที่อนุมัติแล้ว',
  ACTIVE_TENANCY: 'มีผู้อาศัยอยู่',
};

/** ARCHIVED: it has a history, which is kept. BLOCKED only with `dryRun`; otherwise that is 409. */
const removalResult = z.enum(['DELETED', 'ARCHIVED', 'BLOCKED']);

/** What a removal of rooms or floors did, or with `dryRun` would do. */
export const removalReportSchema = z
  .object({
    dryRun: z.boolean(),
    /** False: nothing can be removed until the blocked rooms are left out. */
    canRemove: z.boolean(),
    /** Empty when only rooms were asked for. */
    floors: z.array(floorSchema.extend({ result: removalResult })),
    rooms: z.array(
      z
        .object({
          id: z.uuid(),
          number: z.string(),
          floorId: z.uuid(),
          result: removalResult,
          blocker: z.enum(ROOM_BLOCKERS).nullable(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /api/admin/rooms/archived, the latest first. */
export const archivedSchema = z
  .object({
    floors: z.array(floorSchema.extend({ archivedAt: z.iso.datetime() })),
    rooms: z.array(
      z
        .object({
          id: z.uuid(),
          number: z.string(),
          /** An archived floor comes back together with the room. */
          floor: floorSchema.extend({ archived: z.boolean() }),
          typeName: z.string(),
          archivedAt: z.iso.datetime(),
        })
        .strict(),
    ),
  })
  .strict();

/** The card of the public site and what only admins may see. */
export const adminRoomCardSchema = publicRoomCardSchema.extend({
  id: z.uuid(),
  /** Who lives there now. */
  tenantName: z.string().nullable(),
  activeTenancyId: z.uuid().nullable(),
  /** The booking that holds the room now; not one whose hold has ended. */
  activeBookingId: z.uuid().nullable(),
  activeBookingStatus: z.enum(['PENDING', 'APPROVED']).nullable(),
  /** 0 until T39. */
  unpaidBillCount: z.int().min(0),
});

/** GET /api/admin/floor-plan: the shape of GET /api/public/rooms, with more about each room. */
export const adminFloorPlanSchema = publicRoomsSchema.extend({
  floors: z.array(publicFloorSchema.extend({ id: z.uuid(), rooms: z.array(adminRoomCardSchema) })),
});

export type NewRoom = z.output<typeof newRoomSchema>;
export type RoomChanges = z.output<typeof roomChangesSchema>;
export type GenerateRooms = z.output<typeof generateRoomsSchema>;
export type GeneratedRooms = z.output<typeof generatedRoomsSchema>;
export type AdminRoom = z.output<typeof adminRoomSchema>;
export type RemovalReport = z.output<typeof removalReportSchema>;
export type ArchivedItems = z.output<typeof archivedSchema>;
export type AdminRoomCard = z.output<typeof adminRoomCardSchema>;
export type AdminFloorPlan = z.output<typeof adminFloorPlanSchema>;
