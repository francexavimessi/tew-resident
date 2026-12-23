import {
  type AdminPhoto,
  MAX_PHOTOS,
  type NewPhotoFields,
  type PhotoChanges,
} from '@tew-resident/shared/schemas/photos';
import { and, eq, not, type SQL, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { lockRoom } from '../../db/room-lock';
import { photos, rooms, roomTypes } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { fieldsOf, recordAudit } from '../audit/log';
import { assertWholeList } from '../catalog/admin-list';
import type { FileRow, FilesService } from '../files/service';
import { createWithUpload, deleteFileRow } from '../files/with-upload';
import { assertNotArchived, invalidField } from './errors';
import { type PhotoOwner, photoOrder, photosOf } from './photo-list';

/**
 * Photos of rooms and room types, and the floor plan of a type (AC-40, R13).
 *
 * Every change locks the room or type first, so changes of its photos take turns, and one that is
 * removed meanwhile is not found any more. With photos there is always exactly one cover: the first
 * photo becomes it, and when it is deleted, the first of those that are left.
 *
 * What limits an upload: the 20 photos of one owner, and the two pictures that the server processes
 * at a time with eight more waiting (storage/uploads.ts, 503 SERVER_BUSY). There is no limit per
 * admin or per day, so uploading one after the other never runs into one.
 */
export interface PhotosService {
  /** Throws NOT_FOUND, INVALID_TRANSITION, VALIDATION (full), or what an upload throws. */
  add(
    adminId: string,
    owner: PhotoOwner,
    data: Buffer,
    fields: NewPhotoFields,
  ): Promise<AdminPhoto[]>;
  /** Throws NOT_FOUND, INVALID_TRANSITION or LIST_CHANGED. */
  reorder(adminId: string, owner: PhotoOwner, ids: readonly string[]): Promise<AdminPhoto[]>;
  /** Throws NOT_FOUND or INVALID_TRANSITION. */
  update(adminId: string, photoId: string, changes: PhotoChanges): Promise<AdminPhoto[]>;
  /** Throws NOT_FOUND or INVALID_TRANSITION. */
  remove(adminId: string, photoId: string): Promise<AdminPhoto[]>;
  /** Replaces the floor plan of a type, or removes it with null. Throws NOT_FOUND. */
  setFloorPlan(adminId: string, roomTypeId: string, data: Buffer | null): Promise<void>;
}

const ofOwner = (owner: PhotoOwner): SQL =>
  'roomId' in owner ? eq(photos.roomId, owner.roomId) : eq(photos.roomTypeId, owner.roomTypeId);

/** Throws NOT_FOUND, or INVALID_TRANSITION for an archived room. An archived type is still in use. */
async function assertOwner(db: Queryable, owner: PhotoOwner): Promise<void> {
  if ('roomId' in owner) {
    const [room] = await db
      .select({ archivedAt: rooms.archivedAt })
      .from(rooms)
      .where(eq(rooms.id, owner.roomId));
    assertNotArchived('ห้อง', orNotFound(room));
  } else {
    const [type] = await db
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(eq(roomTypes.id, owner.roomTypeId));
    orNotFound(type);
  }
}

/** Without keeping rooms from getting the type meanwhile. */
const lockType = (tx: Transaction, id: string) =>
  tx
    .select({ floorPlanFileId: roomTypes.floorPlanFileId })
    .from(roomTypes)
    .where(eq(roomTypes.id, id))
    .for('no key update');

async function lockOwner(tx: Transaction, owner: PhotoOwner): Promise<void> {
  if ('roomId' in owner) await lockRoom(tx, owner.roomId);
  else await lockType(tx, owner.roomTypeId);
  await assertOwner(tx, owner);
}

async function assertNotFull(db: Queryable, owner: PhotoOwner): Promise<void> {
  if ((await db.$count(photos, ofOwner(owner))) < MAX_PHOTOS) return;
  throw invalidField('file', `ใส่รูปได้ไม่เกิน ${MAX_PHOTOS} รูป กรุณาลบรูปเดิมก่อนเพิ่มรูปใหม่`);
}

/** Makes the first photo the cover if there is none. */
async function ensureCover(tx: Transaction, owner: PhotoOwner): Promise<void> {
  const [cover] = await tx
    .select({ id: photos.id })
    .from(photos)
    .where(and(ofOwner(owner), photos.isCover));
  if (cover) return;
  const [first] = await tx
    .select({ id: photos.id })
    .from(photos)
    .where(ofOwner(owner))
    .orderBy(...photoOrder)
    .limit(1);
  if (first) await tx.update(photos).set({ isCover: true }).where(eq(photos.id, first.id));
}

/** The page of the room has changed, and no photo is left to tell the sitemap. */
async function touchOwner(tx: Transaction, owner: PhotoOwner): Promise<void> {
  const changed = { updatedAt: sql`now()` };
  await ('roomId' in owner
    ? tx.update(rooms).set(changed).where(eq(rooms.id, owner.roomId))
    : tx.update(roomTypes).set(changed).where(eq(roomTypes.id, owner.roomTypeId)));
}

/** Locks the owner of a photo, which never changes, and makes sure that the photo is still there. */
async function lockPhoto(tx: Transaction, id: string) {
  const find = async () => orNotFound((await tx.select().from(photos).where(eq(photos.id, id)))[0]);
  const { roomId, roomTypeId } = await find();
  const owner: PhotoOwner = roomId === null ? { roomTypeId: roomTypeId ?? '' } : { roomId };
  await lockOwner(tx, owner);
  const { fileId } = await find();
  return { owner, fileId };
}

export function createPhotosService({
  db,
  files: storedFiles,
}: {
  db: Database;
  files: FilesService;
}): PhotosService {
  const withUpload = createWithUpload(db, storedFiles);
  const audit = (
    tx: Transaction,
    adminId: string,
    action: string,
    entityId: string | null,
    data: PhotoOwner & { fields?: string[] },
  ) =>
    recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      { action, entity: 'photo', entityId, data: { ...data } },
    );

  return {
    async add(adminId, owner, data, { category, altText, caption }) {
      // Before the work of processing a picture that could not be kept.
      await assertOwner(db, owner);
      await assertNotFull(db, owner);
      return withUpload({ kind: 'ROOM_PHOTO', data }, async (tx, file) => {
        await lockOwner(tx, owner);
        // Again: others may have been stored while this picture was processed.
        await assertNotFull(tx, owner);
        const [photo] = await tx
          .insert(photos)
          .values({
            ...owner,
            fileId: file.id,
            category,
            altText,
            caption,
            sortOrder: sql`(SELECT coalesce(max(sort_order) + 1, 0) FROM ${photos} WHERE ${ofOwner(owner)})`,
          })
          .returning({ id: photos.id });
        await ensureCover(tx, owner);
        await audit(tx, adminId, 'PHOTO_CREATED', orNotFound(photo).id, owner);
        return photosOf(tx, owner);
      });
    },

    reorder: (adminId, owner, ids) =>
      db.transaction(async (tx) => {
        await lockOwner(tx, owner);
        assertWholeList(await tx.select({ id: photos.id }).from(photos).where(ofOwner(owner)), ids);
        await tx.execute(sql`
          UPDATE ${photos} AS photo SET sort_order = wanted.position - 1, updated_at = now()
          FROM unnest(${sql.param([...ids])}::uuid[]) WITH ORDINALITY AS wanted (id, position)
          WHERE photo.id = wanted.id AND photo.sort_order <> wanted.position - 1`);
        await ensureCover(tx, owner);
        await audit(tx, adminId, 'PHOTO_REORDERED', null, owner);
        return photosOf(tx, owner);
      }),

    update: (adminId, photoId, changes) =>
      db.transaction(async (tx) => {
        const { owner } = await lockPhoto(tx, photoId);
        const isThis = eq(photos.id, photoId);
        if (changes.isCover) {
          // First the old one: the database allows one cover at any moment.
          await tx
            .update(photos)
            .set({ isCover: false })
            .where(and(ofOwner(owner), photos.isCover, not(isThis)));
        }
        await tx
          .update(photos)
          .set({ ...changes, updatedAt: sql`now()` })
          .where(isThis);
        await ensureCover(tx, owner);
        await audit(tx, adminId, 'PHOTO_UPDATED', photoId, {
          ...owner,
          fields: fieldsOf(changes),
        });
        return photosOf(tx, owner);
      }),

    async remove(adminId, photoId) {
      const { old, list } = await db.transaction(async (tx) => {
        const { owner, fileId } = await lockPhoto(tx, photoId);
        // Takes the photo with it (ON DELETE CASCADE).
        const old = await deleteFileRow(tx, fileId);
        await ensureCover(tx, owner);
        await touchOwner(tx, owner);
        await audit(tx, adminId, 'PHOTO_DELETED', photoId, owner);
        return { old, list: await photosOf(tx, owner) };
      });
      if (old) await storedFiles.deleteStored(old);
      return list;
    },

    async setFloorPlan(adminId, roomTypeId, data) {
      const isType = eq(roomTypes.id, roomTypeId);
      let old: Pick<FileRow, 'storageKey'> | undefined;
      const replace = async (tx: Transaction, fileId: string | null) => {
        const { floorPlanFileId } = orNotFound((await lockType(tx, roomTypeId))[0]);
        if (floorPlanFileId === fileId) return;
        await tx.update(roomTypes).set({ floorPlanFileId: fileId }).where(isType);
        if (floorPlanFileId !== null) old = await deleteFileRow(tx, floorPlanFileId);
        await recordAudit(
          tx,
          { kind: 'ADMIN', userId: adminId },
          {
            action: 'ROOM_TYPE_UPDATED',
            entity: 'room_type',
            entityId: roomTypeId,
            data: { fields: ['floorPlan'] },
          },
        );
      };
      if (data === null) {
        await db.transaction((tx) => replace(tx, null));
      } else {
        await assertOwner(db, { roomTypeId });
        await withUpload({ kind: 'ROOM_PHOTO', data }, (tx, file) => replace(tx, file.id));
      }
      if (old) await storedFiles.deleteStored(old);
    },
  };
}
