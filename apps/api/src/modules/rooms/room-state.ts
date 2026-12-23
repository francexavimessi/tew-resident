import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { lockRoom } from '../../db/room-lock';
import { floors, rooms } from '../../db/schema';
import { roomStatusView } from '../../db/views';
import { DomainError, orNotFound } from '../../http/errors';
import { recordAudit } from '../audit/log';
import { expireHoldsInTheWay } from '../bookings/expire';

/**
 * Status and price of a live room on a live floor, or undefined. The status is computed on read
 * (R3) and stays true only while the room is locked, so lock it first.
 */
export async function readRoomState(tx: Transaction, roomId: string) {
  const [room] = await tx
    .select({
      status: roomStatusView.status,
      rentSatang: rooms.monthlyRentSatang,
      depositSatang: rooms.depositSatang,
    })
    .from(rooms)
    .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
    .innerJoin(floors, eq(floors.id, rooms.floorId))
    .where(and(eq(rooms.id, roomId), isNull(floors.archivedAt)));
  return room;
}

/**
 * The live rooms with these numbers, in any letter case, and their status at this moment. Nothing
 * is locked: this only saves work that would be in vain.
 */
export async function findRoomsByNumber(db: Queryable, numbers: readonly string[]) {
  return db
    .select({ id: rooms.id, number: rooms.number, status: roomStatusView.status })
    .from(rooms)
    .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
    .innerJoin(floors, eq(floors.id, rooms.floorId))
    .where(
      and(
        inArray(
          sql`lower(${rooms.number})`,
          numbers.map((number) => number.toLowerCase()),
        ),
        isNull(rooms.archivedAt),
        isNull(floors.archivedAt),
      ),
    );
}

/** The one with this number, or undefined. */
export const findRoomByNumber = async (db: Queryable, number: string) =>
  (await findRoomsByNumber(db, [number]))[0];

/**
 * AVAILABLE ↔ MAINTENANCE (AC-17). Does nothing when the room is that already. Throws NOT_FOUND, or
 * INVALID_TRANSITION for a room that somebody has booked or lives in.
 */
export async function setMaintenance(
  db: Database,
  adminId: string,
  roomId: string,
  on: boolean,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockRoom(tx, roomId);
    await expireHoldsInTheWay(tx, { roomId });
    const { status } = orNotFound(await readRoomState(tx, roomId));
    if (status === 'RESERVED' || status === 'OCCUPIED') {
      throw new DomainError(
        'INVALID_TRANSITION',
        status === 'RESERVED'
          ? 'ห้องนี้มีการจองอยู่ จึงเปลี่ยนสถานะปิดปรับปรุงไม่ได้'
          : 'ห้องนี้มีผู้อาศัยอยู่ จึงเปลี่ยนสถานะปิดปรับปรุงไม่ได้',
      );
    }
    if ((status === 'MAINTENANCE') === on) return;
    await tx.update(rooms).set({ isUnderMaintenance: on }).where(eq(rooms.id, roomId));
    await recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      { action: 'ROOM_MAINTENANCE_SET', entity: 'room', entityId: roomId, data: { on } },
    );
  });
}
