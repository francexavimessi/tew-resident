import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { roomTags, roomTypes } from '../../db/schema';
import { invalidField } from './errors';

/**
 * What an admin picks for a room. An archived type or tag cannot be picked, and the foreign key
 * would accept it: so the row is read with KEY SHARE, which also keeps it from being archived or
 * deleted until `tx` ends. db/lock-order.ts (7) says in which order to call these.
 */

/** Throws VALIDATION. */
export async function chooseType(tx: Transaction, id: string): Promise<void> {
  const [type] = await tx
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(and(eq(roomTypes.id, id), isNull(roomTypes.archivedAt)))
    .for('key share');
  if (!type) throw invalidField('roomTypeId', 'ประเภทห้องนี้เลิกใช้แล้ว กรุณาเลือกประเภทอื่น');
}

/** Throws VALIDATION. `ids` without repeats. */
export async function chooseTags(tx: Transaction, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const tags = await tx
    .select({ id: roomTags.id })
    .from(roomTags)
    .where(and(inArray(roomTags.id, [...ids]), isNull(roomTags.archivedAt)))
    .orderBy(asc(roomTags.id))
    .for('key share');
  if (tags.length < ids.length) {
    throw invalidField('tagIds', 'มีแท็กที่เลิกใช้หรือถูกลบไปแล้ว กรุณาเลือกใหม่');
  }
}
