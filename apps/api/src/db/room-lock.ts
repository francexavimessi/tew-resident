import { eq } from 'drizzle-orm';

import type { Transaction } from './client';
import { rooms } from './schema';

/**
 * Locks one room row (`SELECT id FROM rooms WHERE id = $1 FOR UPDATE`) until the transaction ends,
 * so every change to the same room runs one at a time (plan A3, "one transaction" rule, step 1).
 * Call it before changing a booking, a tenancy, the maintenance flag or a resident account of the
 * room; lock-order.ts says what may be locked before and after it. Archived rooms are locked too;
 * the caller decides what to do.
 *
 * @returns false when the room does not exist.
 */
export async function lockRoom(tx: Transaction, roomId: string): Promise<boolean> {
  const locked = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .for('update');
  return locked.length === 1;
}
