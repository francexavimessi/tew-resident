import type { AdminFloorItem } from '@tew-resident/shared/schemas/floors';
import { eq } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { lockFloors } from '../../db/lock-order';
import { floors, rooms } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { recordAudit } from '../audit/log';
import { toNumberError } from './errors';

/** Bringing archived floors and rooms back (AC-39). What is not archived is left as it is. */

async function bringFloorBack(tx: Transaction, adminId: string, id: string) {
  const floor = orNotFound((await lockFloors(tx, [id]))[0]);
  if (floor.archivedAt === null) return floor;
  await tx.update(floors).set({ archivedAt: null }).where(eq(floors.id, id));
  await recordAudit(
    tx,
    { kind: 'ADMIN', userId: adminId },
    { action: 'FLOOR_RESTORED', entity: 'floor', entityId: id },
  );
  return floor;
}

async function numbersFree<Result>(run: () => Promise<Result>): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    throw toNumberError(error);
  }
}

/** Without its rooms, which are restored one by one. Throws NOT_FOUND or DUPLICATE_FLOOR_NUMBER. */
export const restoreFloor = (
  db: Database,
  adminId: string,
  floorId: string,
): Promise<AdminFloorItem> =>
  numbersFree(() =>
    db.transaction(async (tx) => {
      const { id, number, label } = await bringFloorBack(tx, adminId, floorId);
      return { id, number, label };
    }),
  );

/**
 * The room, and its floor if that is archived too. An archived type or tag stays with the room.
 * Throws NOT_FOUND, DUPLICATE_ROOM_NUMBER or DUPLICATE_FLOOR_NUMBER.
 */
export const restoreRoom = (db: Database, adminId: string, roomId: string): Promise<void> =>
  numbersFree(() =>
    db.transaction(async (tx) => {
      const where = eq(rooms.id, roomId);
      const columns = { floorId: rooms.floorId, archivedAt: rooms.archivedAt };
      const seen = orNotFound((await tx.select(columns).from(rooms).where(where))[0]);
      if (seen.archivedAt === null) return;
      // The floor comes before the room (db/lock-order.ts), so the room is read again.
      await bringFloorBack(tx, adminId, seen.floorId);
      const room = orNotFound((await tx.select(columns).from(rooms).where(where).for('update'))[0]);
      if (room.archivedAt === null) return;
      if (room.floorId !== seen.floorId) {
        throw new DomainError(
          'INVALID_TRANSITION',
          'ห้องนี้เพิ่งถูกเปลี่ยนแปลง กรุณาโหลดหน้านี้ใหม่แล้วลองอีกครั้ง',
        );
      }
      await tx.update(rooms).set({ archivedAt: null }).where(where);
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        { action: 'ROOM_RESTORED', entity: 'room', entityId: roomId },
      );
    }),
  );
