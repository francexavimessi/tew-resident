import type { AdminFloorItem, FloorChanges, NewFloor } from '@tew-resident/shared/schemas/floors';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { floors } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { fieldsOf, recordAudit } from '../audit/log';
import { assertNotArchived, toNumberError } from '../rooms/errors';

/** Floors (AC-17, AC-30). They are removed and restored with their rooms: rooms/removal.ts. */

const columns = { id: floors.id, number: floors.number, label: floors.label };

/** Throws DUPLICATE_FLOOR_NUMBER. */
export async function createFloor(
  db: Database,
  adminId: string,
  { number, label = `ชั้น ${number}` }: NewFloor,
): Promise<AdminFloorItem> {
  try {
    return await db.transaction(async (tx) => {
      const [floor] = await tx.insert(floors).values({ number, label }).returning(columns);
      if (!floor) throw new Error('insert into floors returned no row');
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        { action: 'FLOOR_CREATED', entity: 'floor', entityId: floor.id },
      );
      return floor;
    });
  } catch (error) {
    throw toNumberError(error);
  }
}

/** Throws NOT_FOUND, INVALID_TRANSITION (archived) or DUPLICATE_FLOOR_NUMBER. */
export async function updateFloor(
  db: Database,
  adminId: string,
  id: string,
  changes: FloorChanges,
): Promise<AdminFloorItem> {
  try {
    return await db.transaction(async (tx) => {
      const [floor] = await tx
        .update(floors)
        .set({ ...changes, updatedAt: sql`now()` })
        .where(and(eq(floors.id, id), isNull(floors.archivedAt)))
        .returning(columns);
      if (!floor) {
        const [found] = await tx.select().from(floors).where(eq(floors.id, id));
        assertNotArchived('ชั้น', orNotFound(found));
      }
      await recordAudit(
        tx,
        { kind: 'ADMIN', userId: adminId },
        {
          action: 'FLOOR_UPDATED',
          entity: 'floor',
          entityId: id,
          data: { fields: fieldsOf(changes) },
        },
      );
      return orNotFound(floor);
    });
  } catch (error) {
    throw toNumberError(error);
  }
}
