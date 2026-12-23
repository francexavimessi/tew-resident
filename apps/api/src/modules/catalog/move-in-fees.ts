import type {
  MoveInFeeChanges,
  MoveInFeeItem,
  NewMoveInFee,
} from '@tew-resident/shared/schemas/catalog';
import { asc, eq, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { isPgError, PG_ERROR } from '../../db/errors';
import { moveInFees } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { type AdminList, createAdminList } from './admin-list';

/** One-off fees at move-in, for one room type or for all (AC-42). */
export function createMoveInFeeList(
  db: Database,
): AdminList<NewMoveInFee, MoveInFeeChanges, MoveInFeeItem> {
  return createAdminList<NewMoveInFee, MoveInFeeChanges, MoveInFeeItem>(db, {
    entity: 'move_in_fee',
    table: moveInFees,
    read: (queryable, id) =>
      queryable
        .select({
          id: moveInFees.id,
          label: moveInFees.labelTh,
          amountSatang: moveInFees.amountSatang,
          roomTypeId: moveInFees.roomTypeId,
        })
        .from(moveInFees)
        .where(id === undefined ? undefined : eq(moveInFees.id, id))
        .orderBy(asc(moveInFees.sortOrder), asc(moveInFees.createdAt), asc(moveInFees.id)),
    insert: (tx, { label, amountSatang, roomTypeId }, sortOrder) =>
      tx
        .insert(moveInFees)
        .values({ labelTh: label, amountSatang, roomTypeId, sortOrder })
        .returning({ id: moveInFees.id }),
    update: (tx, id, { label, amountSatang, roomTypeId }) =>
      tx
        .update(moveInFees)
        .set({ labelTh: label, amountSatang, roomTypeId, updatedAt: sql`now()` })
        .where(eq(moveInFees.id, id))
        .returning({ id: moveInFees.id }),
    toDomainError: (error) =>
      isPgError(error, PG_ERROR.FOREIGN_KEY_VIOLATION)
        ? new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
            fields: { roomTypeId: 'ไม่พบประเภทห้องนี้' },
          })
        : undefined,
  });
}
