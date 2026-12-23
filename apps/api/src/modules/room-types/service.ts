import { floorPlanAlt } from '@tew-resident/shared/photo-alt';
import type {
  NewRoomType,
  RoomType,
  RoomTypeChanges,
} from '@tew-resident/shared/schemas/room-types';
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { amenities, files, photos, roomTypeAmenities, roomTypes, rooms } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { PUBLIC_FILE_KINDS } from '../../storage/uploads';
import { type AdminList, createAdminList, type Removed } from '../catalog/admin-list';
import { duplicateCode } from '../catalog/duplicate-code';
import type { FilesService } from '../files/service';
import { mediaSrc } from '../public/gallery';

async function readRoomTypes(db: Queryable, id?: string): Promise<RoomType[]> {
  const rows = await db
    .select({
      id: roomTypes.id,
      code: roomTypes.code,
      name: roomTypes.nameTh,
      description: roomTypes.description,
      tourUrl: roomTypes.tourUrl,
      amenityIds: sql<string[]>`ARRAY(
        SELECT ${amenities.id}::text FROM ${roomTypeAmenities}
        JOIN ${amenities} ON ${amenities.id} = ${roomTypeAmenities.amenityId}
        WHERE ${roomTypeAmenities.roomTypeId} = ${roomTypes.id}
        ORDER BY ${amenities.sortOrder}, ${amenities.code})`,
      floorPlanId: files.id,
      archived: sql<boolean>`${isNotNull(roomTypes.archivedAt)}`,
      roomCount: sql<number>`(
        SELECT count(*)::int FROM ${rooms} WHERE ${rooms.roomTypeId} = ${roomTypes.id})`,
    })
    .from(roomTypes)
    .leftJoin(
      files,
      and(eq(files.id, roomTypes.floorPlanFileId), inArray(files.kind, [...PUBLIC_FILE_KINDS])),
    )
    .where(id === undefined ? undefined : eq(roomTypes.id, id))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.code));
  return rows.map(({ floorPlanId, ...type }) => ({
    ...type,
    floorPlan:
      floorPlanId === null ? null : { src: mediaSrc(floorPlanId), alt: floorPlanAlt(type.name) },
  }));
}

/**
 * Gives a type exactly these amenities. The amenities it has and gets are locked first, in one
 * order, so it cannot deadlock with somebody deleting one of them.
 */
async function setAmenities(tx: Transaction, roomTypeId: string, ids: readonly string[]) {
  const current = tx
    .select({ id: roomTypeAmenities.amenityId })
    .from(roomTypeAmenities)
    .where(eq(roomTypeAmenities.roomTypeId, roomTypeId));
  const locked = await tx
    .select({ id: amenities.id })
    .from(amenities)
    .where(or(inArray(amenities.id, [...ids]), inArray(amenities.id, current)))
    .orderBy(asc(amenities.id))
    .for('key share');
  const known = new Set(locked.map(({ id }) => id));
  if (ids.some((id) => !known.has(id))) {
    throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
      fields: { amenityIds: 'มีสิ่งอำนวยความสะดวกที่ถูกลบไปแล้ว กรุณาเลือกใหม่' },
    });
  }
  await tx.delete(roomTypeAmenities).where(eq(roomTypeAmenities.roomTypeId, roomTypeId));
  if (ids.length > 0) {
    await tx.insert(roomTypeAmenities).values(ids.map((amenityId) => ({ roomTypeId, amenityId })));
  }
}

/**
 * Archives a type that rooms use, archived rooms included; deletes any other for good, with its
 * photos, floor plan and fees. A room that gets the type at this moment needs the type's row too
 * (foreign key): either it is counted here, or it waits and then finds the type archived or gone.
 */
async function removeRoomType(
  tx: Transaction,
  storedFiles: FilesService,
  id: string,
): Promise<Removed | null> {
  const [type] = await tx
    .select({ archivedAt: roomTypes.archivedAt, floorPlanFileId: roomTypes.floorPlanFileId })
    .from(roomTypes)
    .where(eq(roomTypes.id, id))
    .for('update');
  if (!type) return null;

  const [used] = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.roomTypeId, id))
    .limit(1);
  if (used) {
    if (type.archivedAt === null) {
      await tx
        .update(roomTypes)
        .set({ archivedAt: sql`now()` })
        .where(eq(roomTypes.id, id));
    }
    return { result: 'ARCHIVED', isChange: type.archivedAt === null };
  }

  const pictures = await tx
    .select({ fileId: photos.fileId })
    .from(photos)
    .where(eq(photos.roomTypeId, id));
  const fileIds = pictures.map(({ fileId }) => fileId);
  if (type.floorPlanFileId !== null) fileIds.push(type.floorPlanFileId);
  await tx.delete(roomTypes).where(eq(roomTypes.id, id));
  const deleted = await tx
    .delete(files)
    .where(inArray(files.id, fileIds))
    .returning({ storageKey: files.storageKey });
  return {
    result: 'DELETED',
    afterCommit: async () => {
      for (const file of deleted) await storedFiles.deleteStored(file);
    },
  };
}

/** Room types (AC-30). */
export function createRoomTypeList(
  db: Database,
  storedFiles: FilesService,
): AdminList<NewRoomType, RoomTypeChanges, RoomType> {
  return createAdminList<NewRoomType, RoomTypeChanges, RoomType>(db, {
    entity: 'room_type',
    table: roomTypes,
    read: readRoomTypes,
    async insert(tx, { code, name, description, tourUrl, amenityIds }, sortOrder) {
      const created = await tx
        .insert(roomTypes)
        .values({ code, nameTh: name, description, tourUrl, sortOrder })
        .returning({ id: roomTypes.id });
      for (const { id } of created) await setAmenities(tx, id, amenityIds ?? []);
      return created;
    },
    async update(tx, id, { code, name, description, tourUrl, amenityIds, archived }) {
      const updated = await tx
        .update(roomTypes)
        .set({
          code,
          nameTh: name,
          description,
          tourUrl,
          archivedAt: archived === false ? null : undefined,
          updatedAt: sql`now()`,
        })
        .where(eq(roomTypes.id, id))
        .returning({ id: roomTypes.id });
      if (updated.length > 0 && amenityIds) await setAmenities(tx, id, amenityIds);
      return updated;
    },
    remove: (tx, id) => removeRoomType(tx, storedFiles, id),
    toDomainError: (error) => duplicateCode(error, 'room_types_code_uq'),
  });
}
