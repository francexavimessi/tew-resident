import type { NewRoom, RoomChanges } from '@tew-resident/shared/schemas/rooms';
import { and, eq, inArray, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { keepLiveFloor } from '../../db/lock-order';
import { lockRoom } from '../../db/room-lock';
import { roomAmenities, rooms, roomTagAssignments } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { fieldsOf, recordAudit } from '../audit/log';
import { chooseAmenities } from '../catalog/choose-amenities';
import { chooseTags, chooseType } from './choices';
import { chooseForNewRooms, insertRooms, placeOnFloor } from './create';
import { assertNotArchived, invalidField, toNumberError } from './errors';

/**
 * Adding and changing one room (AC-17, AC-18). A booking or tenancy keeps the rent and deposit it
 * was made with, so a new price is for new bookings only.
 */

const floorGone = () => invalidField('floorId', 'ชั้นนี้ถูกลบไปแล้ว กรุณาเลือกชั้นอื่น');

/** Returns the id. Throws VALIDATION or DUPLICATE_ROOM_NUMBER. */
export async function createRoom(db: Database, adminId: string, room: NewRoom): Promise<string> {
  const { floorId, number, roomTypeId, tagIds, amenityIds, rentSatang, ...rest } = room;
  try {
    return await db.transaction(async (tx) => {
      if (!(await keepLiveFloor(tx, floorId))) throw floorGone();
      await chooseForNewRooms(tx, { roomTypeId, tagIds, amenityIds });
      const [id] = await insertRooms(tx, {
        numbers: [number],
        values: { floorId, roomTypeId, monthlyRentSatang: rentSatang, ...rest },
        tagIds,
        amenityIds,
      });
      if (id === undefined) throw new Error('insert into rooms returned no row');
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        { action: 'ROOM_CREATED', entity: 'room', entityId: id },
      );
      return id;
    });
  } catch (error) {
    throw toNumberError(error);
  }
}

/** Gives the room exactly these tags. Those it has already may be archived ones. */
async function setTags(tx: Transaction, roomId: string, ids: readonly string[]): Promise<void> {
  const ofRoom = eq(roomTagAssignments.roomId, roomId);
  const current = await tx
    .select({ tagId: roomTagAssignments.tagId })
    .from(roomTagAssignments)
    .where(ofRoom);
  const has = new Set(current.map(({ tagId }) => tagId));
  const added = ids.filter((id) => !has.has(id));
  const removed = [...has].filter((id) => !ids.includes(id));
  await chooseTags(tx, added);
  if (removed.length > 0) {
    await tx
      .delete(roomTagAssignments)
      .where(and(ofRoom, inArray(roomTagAssignments.tagId, removed)));
  }
  if (added.length > 0) {
    await tx.insert(roomTagAssignments).values(added.map((tagId) => ({ roomId, tagId })));
  }
}

async function setAmenities(tx: Transaction, roomId: string, ids: readonly string[]) {
  const ofRoom = eq(roomAmenities.roomId, roomId);
  await chooseAmenities(
    tx,
    ids,
    tx.select({ id: roomAmenities.amenityId }).from(roomAmenities).where(ofRoom),
  );
  await tx.delete(roomAmenities).where(ofRoom);
  if (ids.length > 0) {
    await tx.insert(roomAmenities).values(ids.map((amenityId) => ({ roomId, amenityId })));
  }
}

/** Throws NOT_FOUND, INVALID_TRANSITION (archived), VALIDATION or DUPLICATE_ROOM_NUMBER. */
export async function updateRoom(
  db: Database,
  adminId: string,
  roomId: string,
  changes: RoomChanges,
): Promise<void> {
  const { floorId, number, roomTypeId, tagIds, amenityIds, rentSatang, ...rest } = changes;
  try {
    await db.transaction(async (tx) => {
      // The floor comes before the room (db/lock-order.ts).
      const floor = floorId === undefined ? undefined : await keepLiveFloor(tx, floorId);
      await lockRoom(tx, roomId);
      const [found] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
      const room = orNotFound(found);
      assertNotArchived('ห้อง', room);
      if (floorId !== undefined && !floor) throw floorGone();
      // The type it has may be archived; only a new one is chosen.
      if (roomTypeId !== undefined && roomTypeId !== room.roomTypeId) {
        await chooseType(tx, roomTypeId);
      }
      if (tagIds) await setTags(tx, roomId, tagIds);
      if (amenityIds) await setAmenities(tx, roomId, amenityIds);

      const place = { floorId: floorId ?? room.floorId, number: number ?? room.number };
      const isMoved = place.floorId !== room.floorId || place.number !== room.number;
      await tx
        .update(rooms)
        .set({
          ...rest,
          ...place,
          roomTypeId,
          monthlyRentSatang: rentSatang,
          sortOrder: isMoved ? placeOnFloor(place.floorId, place.number, roomId) : undefined,
          updatedAt: sql`now()`,
        })
        .where(eq(rooms.id, roomId));
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        {
          action: 'ROOM_UPDATED',
          entity: 'room',
          entityId: roomId,
          data: { fields: fieldsOf(changes) },
        },
      );
    });
  } catch (error) {
    throw toNumberError(error);
  }
}
