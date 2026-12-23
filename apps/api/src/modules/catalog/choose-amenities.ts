import { asc, inArray, or, type SQLWrapper } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { amenities } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';

/**
 * Keeps the amenities a room or type has (`current`, a query of ids) and gets (`ids`) until `tx`
 * ends, locked in one order, so it cannot deadlock with somebody deleting one of them. Throws
 * VALIDATION when one of `ids` is gone.
 */
export async function chooseAmenities(
  tx: Transaction,
  ids: readonly string[],
  current?: SQLWrapper,
): Promise<void> {
  if (ids.length === 0 && current === undefined) return;
  const locked = await tx
    .select({ id: amenities.id })
    .from(amenities)
    .where(
      or(
        inArray(amenities.id, [...ids]),
        current === undefined ? undefined : inArray(amenities.id, current),
      ),
    )
    .orderBy(asc(amenities.id))
    .for('key share');
  const known = new Set(locked.map(({ id }) => id));
  if (ids.every((id) => known.has(id))) return;
  throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
    fields: { amenityIds: 'มีสิ่งอำนวยความสะดวกที่ถูกลบไปแล้ว กรุณาเลือกใหม่' },
  });
}
