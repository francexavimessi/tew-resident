import type { Removal as Removed } from '@tew-resident/shared/schemas/fields';
import {
  type RemovalReport,
  ROOM_BLOCKER_TH,
  type RoomBlocker,
} from '@tew-resident/shared/schemas/rooms';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { isPgError, PG_ERROR } from '../../db/errors';
import { lockFloors } from '../../db/lock-order';
import {
  ACTIVE_BOOKING_STATUSES,
  bookings,
  files,
  floors,
  photos,
  roomAmenities,
  rooms,
  tenancies,
} from '../../db/schema';
import { DomainError } from '../../http/errors';
import { recordAudit } from '../audit/log';
import { expireHoldsOfRooms } from '../bookings/expire';
import { chooseAmenities } from '../catalog/choose-amenities';
import type { FileRow, FilesService } from '../files/service';

/**
 * Removing rooms and floors (AC-39, plan A3). All of it or nothing, in one transaction:
 *
 *   1. lock the floors, if floors are removed, then the rooms, each by id
 *   2. end the holds that are over, which would still count as bookings
 *   3. a room with an active booking or an ACTIVE tenancy blocks everything (ROOM_IN_USE)
 *   4. delete each room under a savepoint; if the database refuses because something refers to it
 *      (its history, in whatever table), archive it instead
 *   5. a floor that still has a room, archived now or before, is archived; any other is deleted
 *
 * A dry run does the same and rolls it all back. Files are deleted after the commit, since a
 * rollback could not bring them back; one that cannot be deleted is left for housekeeping (T24).
 *
 * What is archived already stays as it is and is reported as ARCHIVED.
 */
export interface RemovalOptions {
  dryRun: boolean;
}

export interface RemovalDeps {
  db: Database;
  files: Pick<FilesService, 'deleteStored'>;
}

type RoomResult = RemovalReport['rooms'][number];
type FloorResult = RemovalReport['floors'][number];
type StoredFile = Pick<FileRow, 'storageKey'>;

interface Removal {
  floors: FloorResult[];
  rooms: RoomResult[];
  /** No longer referred to. */
  files: StoredFile[];
}

const gone = (message: string) => new DomainError('NOT_FOUND', message);

const roomColumns = {
  id: rooms.id,
  number: rooms.number,
  floorId: rooms.floorId,
  archivedAt: rooms.archivedAt,
};
type LockedRoom = Pick<typeof rooms.$inferSelect, keyof typeof roomColumns>;

/** Why rooms cannot go. The rooms are locked and ended holds are out of the way. */
async function findBlockers(tx: Transaction, ids: string[]): Promise<Map<string, RoomBlocker>> {
  const booked = await tx
    .select({ roomId: bookings.roomId, status: bookings.status })
    .from(bookings)
    .where(
      and(inArray(bookings.roomId, ids), inArray(bookings.status, [...ACTIVE_BOOKING_STATUSES])),
    );
  const livedIn = await tx
    .select({ roomId: tenancies.roomId })
    .from(tenancies)
    .where(and(inArray(tenancies.roomId, ids), eq(tenancies.status, 'ACTIVE')));
  return new Map<string, RoomBlocker>([
    ...booked.map(
      ({ roomId, status }) =>
        [roomId, status === 'APPROVED' ? 'APPROVED_BOOKING' : 'PENDING_BOOKING'] as const,
    ),
    ...livedIn.map(({ roomId }) => [roomId, 'ACTIVE_TENANCY'] as const),
  ]);
}

/** Deletes the room with its photos, or returns null when it has a history. */
async function deleteRoom(tx: Transaction, id: string): Promise<StoredFile[] | null> {
  try {
    return await tx.transaction(async (savepoint) => {
      const pictures = await savepoint
        .select({ fileId: photos.fileId })
        .from(photos)
        .where(eq(photos.roomId, id));
      await savepoint.delete(rooms).where(eq(rooms.id, id));
      if (pictures.length === 0) return [];
      return savepoint
        .delete(files)
        .where(
          inArray(
            files.id,
            pictures.map(({ fileId }) => fileId),
          ),
        )
        .returning({ storageKey: files.storageKey });
    });
  } catch (error) {
    if (isPgError(error, PG_ERROR.FOREIGN_KEY_VIOLATION)) return null;
    throw error;
  }
}

async function takeAway(
  tx: Transaction,
  adminId: string,
  locked: readonly LockedRoom[],
): Promise<Pick<Removal, 'rooms' | 'files'>> {
  const live = locked.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id);
  let blockers = new Map<string, RoomBlocker>();
  if (live.length > 0) {
    await expireHoldsOfRooms(tx, live);
    blockers = await findBlockers(tx, live);
    // Deleting an amenity takes it off its rooms, in no known order.
    await chooseAmenities(
      tx,
      [],
      tx
        .select({ id: roomAmenities.amenityId })
        .from(roomAmenities)
        .where(inArray(roomAmenities.roomId, live)),
    );
  }

  const removal: Pick<Removal, 'rooms' | 'files'> = { rooms: [], files: [] };
  for (const { id, number, floorId, archivedAt } of locked) {
    const blocker = blockers.get(id) ?? null;
    let result: RoomResult['result'] = blocker === null ? 'ARCHIVED' : 'BLOCKED';
    if (archivedAt === null && blocker === null) {
      const deleted = await deleteRoom(tx, id);
      if (deleted === null) {
        await tx
          .update(rooms)
          .set({ archivedAt: sql`now()` })
          .where(eq(rooms.id, id));
      } else {
        result = 'DELETED';
        removal.files.push(...deleted);
      }
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        // The number, because nothing else tells later which room this was.
        { action: `ROOM_${result}`, entity: 'room', entityId: id, data: { number } },
      );
    }
    removal.rooms.push({ id, number, floorId, result, blocker });
  }
  return removal;
}

const byNumber = (a: RoomResult, b: RoomResult) =>
  a.number.length - b.number.length || a.number.localeCompare(b.number, 'en');

const MAX_NAMED = 10;

function roomsInUse(blocked: readonly RoomResult[]): DomainError {
  const why = ({ number, blocker }: RoomResult) =>
    `ห้อง ${number} ${blocker === null ? '' : ROOM_BLOCKER_TH[blocker]}`.trim();
  const more = blocked.length > MAX_NAMED ? ` และอีก ${blocked.length - MAX_NAMED} ห้อง` : '';
  return new DomainError(
    'ROOM_IN_USE',
    `ลบไม่ได้: ${blocked.slice(0, MAX_NAMED).map(why).join(', ')}${more}`,
    { fields: Object.fromEntries(blocked.map((room) => [room.id, why(room)])) },
  );
}

async function run(
  { db, files: storedFiles }: RemovalDeps,
  { dryRun }: RemovalOptions,
  work: (tx: Transaction) => Promise<Removal>,
): Promise<RemovalReport> {
  const undo = new Error('dry run');
  let removal: Removal | undefined;
  try {
    await db.transaction(async (tx) => {
      removal = await work(tx);
      if (dryRun) throw undo;
      const blocked = removal.rooms.filter(({ result }) => result === 'BLOCKED').sort(byNumber);
      if (blocked.length > 0) throw roomsInUse(blocked);
    });
  } catch (error) {
    if (error !== undo) throw error;
  }
  if (removal === undefined) throw new Error('the removal has no result');
  if (!dryRun) {
    for (const file of removal.files) await storedFiles.deleteStored(file);
  }
  return {
    dryRun,
    canRemove: removal.rooms.every(({ result }) => result !== 'BLOCKED'),
    floors: [...removal.floors].sort((a, b) => b.number - a.number),
    rooms: [...removal.rooms].sort(byNumber),
  };
}

/** Throws NOT_FOUND when one of the rooms is gone, or ROOM_IN_USE with a field for each such room. */
export const removeRooms = (
  deps: RemovalDeps,
  adminId: string,
  roomIds: readonly string[],
  options: RemovalOptions,
): Promise<RemovalReport> =>
  run(deps, options, async (tx) => {
    const locked = await tx
      .select(roomColumns)
      .from(rooms)
      .where(inArray(rooms.id, [...roomIds]))
      .orderBy(asc(rooms.id))
      .for('update');
    if (locked.length < new Set(roomIds).size) {
      throw gone('มีห้องที่ถูกลบไปแล้ว กรุณาโหลดหน้านี้ใหม่');
    }
    return { floors: [], ...(await takeAway(tx, adminId, locked)) };
  });

/** Removes floors with all their rooms. Throws NOT_FOUND or ROOM_IN_USE, like removeRooms. */
export const removeFloors = (
  deps: RemovalDeps,
  adminId: string,
  floorIds: readonly string[],
  options: RemovalOptions,
): Promise<RemovalReport> =>
  run(deps, options, async (tx) => {
    const lockedFloors = await lockFloors(tx, floorIds);
    if (lockedFloors.length < new Set(floorIds).size) {
      throw gone('มีชั้นที่ถูกลบไปแล้ว กรุณาโหลดหน้านี้ใหม่');
    }
    // No room comes to these floors any more. One that is leaving is waited for, and then not
    // selected: Postgres checks the condition again on the row it gets.
    const lockedRooms = await tx
      .select(roomColumns)
      .from(rooms)
      .where(and(inArray(rooms.floorId, [...floorIds]), isNull(rooms.archivedAt)))
      .orderBy(asc(rooms.id))
      .for('update');
    const taken = await takeAway(tx, adminId, lockedRooms);

    const results: FloorResult[] = [];
    for (const { id, number, label, archivedAt } of lockedFloors) {
      const isBlocked = taken.rooms.some(
        (room) => room.floorId === id && room.result === 'BLOCKED',
      );
      let result: FloorResult['result'] = isBlocked ? 'BLOCKED' : 'ARCHIVED';
      if (archivedAt === null && !isBlocked) {
        const kept = await tx.$count(rooms, eq(rooms.floorId, id));
        if (kept === 0) {
          result = 'DELETED';
          await tx.delete(floors).where(eq(floors.id, id));
        } else {
          await tx
            .update(floors)
            .set({ archivedAt: sql`now()` })
            .where(eq(floors.id, id));
        }
        await recordAudit(
          tx,
          { kind: 'ADMIN', userId: adminId },
          { action: `FLOOR_${result}`, entity: 'floor', entityId: id, data: { number } },
        );
      }
      results.push({ id, number, label, result });
    }
    return { floors: results, ...taken };
  });

/** The answer of a DELETE of one room or floor, which throws when it is blocked. */
export function singleResult([only]: readonly { result: string }[]): Removed {
  if (only?.result === 'DELETED' || only?.result === 'ARCHIVED') return { result: only.result };
  throw new Error('the removal has no result');
}
