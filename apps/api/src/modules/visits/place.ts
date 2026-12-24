import { and, asc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Transaction } from '../../db/client';
import { lockVisitSchedule } from '../../db/lock-order';
import { ACTIVE_VISIT_STATUSES, visits, visitSlots } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { slotUnavailable } from './errors';
import { isUpcoming, offeredSlot, readSchedule } from './schedule.service';

const isActive = inArray(visits.status, [...ACTIVE_VISIT_STATUSES]);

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
 * A slot has one end for all its visits. It is never moved forward while somebody is in the slot:
 * they would be there without being counted. So after a change to shorter slots, one that was taken
 * before still reaches into the next ones, and whoever joins it takes a place in those as well.
 *
 * Slots are locked by their start: those that reach into this one, this one, and the one a visit
 * leaves. Whoever waits for the last one then gets the place. Two visits that could meet always have
 * one slot to wait for in common: the same one, or the earlier one, which reaches into the later.
 * Other slots of an older schedule that begin during this one need no lock, since nobody can join
 * them any more.
 */
export async function takePlace(tx: Transaction, startsAt: Date, moving?: Moving): Promise<string> {
  await lockVisitSchedule(tx, 'share');
  const current = await readSchedule(tx);
  const slot = offeredSlot(current, startsAt);

  const leavesFirst = moving !== undefined && moving.from.startsAt < startsAt;
  await tx
    .select({ id: visitSlots.id })
    .from(visitSlots)
    .where(
      or(
        and(lt(visitSlots.startsAt, startsAt), gt(visitSlots.endsAt, startsAt)),
        leavesFirst ? eq(visitSlots.id, moving.from.id) : undefined,
      ),
    )
    .orderBy(asc(visitSlots.startsAt))
    .for('update');

  // Makes the row or locks it.
  const [taking] = await tx
    .insert(visitSlots)
    .values(slot)
    .onConflictDoUpdate({ target: visitSlots.startsAt, set: { updatedAt: sql`now()` } })
    .returning({ id: visitSlots.id, endsAt: visitSlots.endsAt });
  const { id, endsAt } = orNotFound(taking);
  if (moving && !leavesFirst) {
    await tx
      .select({ id: visitSlots.id })
      .from(visitSlots)
      .where(eq(visitSlots.id, moving.from.id))
      .for('update');
  }

  // With the row locked nobody can join, so this stays true until `tx` ends.
  const isKept =
    endsAt > slot.endsAt && (await tx.$count(visits, and(eq(visits.slotId, id), isActive))) > 0;
  const until = isKept ? endsAt : slot.endsAt;
  if (until.getTime() !== endsAt.getTime()) {
    await tx.update(visitSlots).set({ endsAt: until }).where(eq(visitSlots.id, id));
  }

  const taken = await tx
    .select({ id: visits.id })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(
      and(
        isUpcoming,
        lt(visitSlots.startsAt, until),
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
