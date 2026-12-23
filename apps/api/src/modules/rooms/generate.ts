import {
  RoomNumberingError,
  roomNumbersFor,
  type RoomNumberRange,
} from '@tew-resident/shared/room-numbering';
import type { GeneratedRooms, GenerateRooms } from '@tew-resident/shared/schemas/rooms';
import { asc, eq, inArray, sql } from 'drizzle-orm';

import type { Database, Queryable } from '../../db/client';
import { keepLiveFloor } from '../../db/lock-order';
import { floors, rooms } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { recordAudit } from '../audit/log';
import { chooseForNewRooms, insertRooms } from './create';
import {
  assertNotArchived,
  duplicateRoomNumber,
  duplicateRoomNumbers,
  invalidField,
  isNumberTaken,
} from './errors';

/** The rules of room-numbering.ts, as VALIDATION of the field that is wrong. */
function numbersOf(range: RoomNumberRange): string[] {
  try {
    return roomNumbersFor(range);
  } catch (error) {
    if (error instanceof RoomNumberingError) throw invalidField(error.field, error.message);
    throw error;
  }
}

/** Which of the numbers rooms have, in any letter case, as those rooms write them. */
async function clashesOf(db: Queryable, numbers: readonly string[]) {
  const same = await db
    .select({ number: rooms.number, archivedAt: rooms.archivedAt })
    .from(rooms)
    .where(
      inArray(
        sql`lower(${rooms.number})`,
        numbers.map((number) => number.toLowerCase()),
      ),
    )
    .orderBy(asc(sql`length(${rooms.number})`), asc(rooms.number));
  const taken = same.filter(({ archivedAt }) => archivedAt === null).map(({ number }) => number);
  const archived = same.filter(({ archivedAt }) => archivedAt !== null);
  return { taken, archived: [...new Set(archived.map(({ number }) => number))] };
}

/**
 * Creates many rooms at once, or none (AC-30). `dryRun` checks the same things in the same order;
 * only a number that is taken is part of its answer, instead of an error.
 *
 * Throws NOT_FOUND, INVALID_TRANSITION (archived floor), VALIDATION or DUPLICATE_ROOM_NUMBER with a
 * field for each number that is taken.
 */
export async function generateRooms(
  db: Database,
  adminId: string,
  floorId: string,
  request: GenerateRooms,
): Promise<GeneratedRooms> {
  const { from, to, template, prefix, suffix, dryRun, tagIds, amenityIds } = request;
  const { roomTypeId, sizeSqm, rentSatang, depositSatang } = request;
  let numbers: string[] = [];
  try {
    return await db.transaction(async (tx) => {
      const live = await keepLiveFloor(tx, floorId);
      if (!live) {
        const [floor] = await tx.select().from(floors).where(eq(floors.id, floorId));
        assertNotArchived('ชั้น', orNotFound(floor));
      }
      const { number: floor } = orNotFound(live);
      numbers = numbersOf({ floor, from, to, template, prefix, suffix });
      await chooseForNewRooms(tx, { roomTypeId, tagIds, amenityIds });
      const { taken, archived } = await clashesOf(tx, numbers);
      const report = { dryRun, numbers, taken, archived };
      if (dryRun) return report;
      if (taken.length > 0) throw duplicateRoomNumbers(taken);

      const roomIds = await insertRooms(tx, {
        numbers,
        values: {
          ...{ floorId, roomTypeId, sizeSqm },
          ...{ monthlyRentSatang: rentSatang, depositSatang },
        },
        tagIds,
        amenityIds,
      });
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        { action: 'ROOMS_GENERATED', entity: 'floor', entityId: floorId, data: { roomIds } },
      );
      return report;
    });
  } catch (error) {
    if (!isNumberTaken(error)) throw error;
    // Someone else took a number after we looked.
    const { taken } = await clashesOf(db, numbers);
    throw taken.length > 0 ? duplicateRoomNumbers(taken) : duplicateRoomNumber();
  }
}
