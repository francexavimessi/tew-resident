import { and, eq, gt, lt, ne, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Transaction } from '../../db/client';
import { lockVisitSchedule } from '../../db/lock-order';
import { visits, visitSlots } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { slotUnavailable } from './errors';
import { isUpcoming, offeredSlot, readSchedule } from './schedule.service';

/** The visit that is to move, and the slot it leaves. */
interface Moving {
  visitId: string;
  from: { id: string; startsAt: Date };
}

/**
 * Finds a place in the slot that starts then and keeps it for `tx` (AC-54, R1): put the visit there
 * and commit. The only way into a slot, for new visits and moved ones, so all of them take turns.
 * Returns the id of the slot. Throws SLOT_FULL; then undo what `tx` did here.
 *
 * Slots are locked by their start, the one a visit leaves too: whoever waits for that one then gets
 * the place. A visit made by an older schedule takes a place in each slot it overlaps. That needs
 * no further locks, since nobody can join such a slot any more.
 */
export async function takePlace(tx: Transaction, startsAt: Date, moving?: Moving): Promise<string> {
  await lockVisitSchedule(tx, 'share');
  const current = await readSchedule(tx);
  const slot = offeredSlot(current, startsAt);

  // Makes the row or locks it, and gives it the end that the schedule has now.
  const take = async () => {
    const [row] = await tx
      .insert(visitSlots)
      .values(slot)
      .onConflictDoUpdate({
        target: visitSlots.startsAt,
        set: { endsAt: slot.endsAt, updatedAt: sql`now()` },
      })
      .returning({ id: visitSlots.id });
    return orNotFound(row).id;
  };
  const leave = async ({ from }: Moving) => {
    await tx
      .select({ id: visitSlots.id })
      .from(visitSlots)
      .where(eq(visitSlots.id, from.id))
      .for('update');
  };

  const leavesFirst = moving !== undefined && moving.from.startsAt < startsAt;
  if (moving && leavesFirst) await leave(moving);
  const id = await take();
  if (moving && !leavesFirst) await leave(moving);

  const taken = await tx
    .select({ id: visits.id })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(
      and(
        isUpcoming,
        lt(visitSlots.startsAt, slot.endsAt),
        gt(visitSlots.endsAt, slot.startsAt),
        moving && ne(visits.id, moving.visitId),
      ),
    );
  if (taken.length >= current.schedule.capacityPerSlot) throw slotUnavailable('FULL');

  // It may have started during the wait for the lock.
  const [still] = await tx
    .select({ id: visitSlots.id })
    .from(visitSlots)
    .where(and(eq(visitSlots.id, id), gt(visitSlots.startsAt, currentTime)));
  if (!still) throw slotUnavailable('NOT_OFFERED');
  return id;
}
