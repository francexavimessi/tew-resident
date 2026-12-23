import { eq, type SQL, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Transaction } from '../../db/client';
import { ACTIVE_VISIT_STATUSES, visits, visitSlots } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { wrongStatus } from './errors';

/**
 * Locks the one visit that `which` matches and returns it as it is then, with its slot. Throws
 * NOT_FOUND, or INVALID_TRANSITION once it has a final status.
 *
 * The slot is read in a second statement: a join would use the slot from before the wait and lose
 * the row of a visit that was moved meanwhile.
 */
export async function lockOpenVisit(tx: Transaction, which: SQL | undefined) {
  const [found] = await tx.select().from(visits).where(which).for('update');
  const visit = orNotFound(found);
  const [slot] = await tx
    .select({
      startsAt: visitSlots.startsAt,
      hasStarted: sql<boolean>`${visitSlots.startsAt} <= ${currentTime}`,
      isOver: sql<boolean>`${visitSlots.endsAt} <= ${currentTime}`,
    })
    .from(visitSlots)
    .where(eq(visitSlots.id, visit.slotId));
  if (!(ACTIVE_VISIT_STATUSES as readonly string[]).includes(visit.status)) {
    throw wrongStatus(visit.status);
  }
  return { ...visit, ...orNotFound(slot) };
}
