import { normalizeEmail } from '@tew-resident/shared/email';
import { normalizePhone } from '@tew-resident/shared/phone';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { lockEmail } from '../../db/lock-order';
import { rooms, visitRooms, visits, visitSlots } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { type AuditActor, recordAudit } from '../audit/log';
import { revokeForItem } from '../booker/manage-links';
import { ownVisits } from '../booker/ownership';
import type { Booker } from '../booker/session';
import { invalid, requireReason } from '../bookings/errors';
import type { BookingContact } from '../bookings/service';
import { assertNotBlocked } from '../contacts/policy';
import { recordEvent } from '../notifications/outbox';
import { activeVisitExists, roomsNotAvailable, wrongStatus, wrongTime } from './errors';
import { takePlace } from './place';
import { isUpcoming } from './schedule.service';
import { lockOpenVisit } from './transition';

/**
 * The life of a viewing (spec 3.1, AC-54 to AC-56):
 *
 *   REQUESTED            → CONFIRMED          confirmVisit         until the slot is over
 *   REQUESTED, CONFIRMED → CONFIRMED          rescheduleVisit      to another slot on offer
 *                        → CANCELLED          cancelVisit          with a reason, at any time
 *                                             cancelVisitByBooker  until the slot starts
 *                        → ATTENDED, NO_SHOW  markOutcome          once the slot has started
 *   ATTENDED             → a booking          createBooking (bookings/service.ts), source VISIT
 *
 * A visit never changes or holds a room, and nothing that happens to a room changes a visit
 * (AC-55). One without a result stays as it is for good (G26), but from the end of its slot on it
 * no longer counts as the one upcoming visit of its email.
 *
 * Each step is one transaction with its audit row and its event, in the lock order of
 * db/lock-order.ts. Emails go out after the commit (T16), so none of them can fail an action.
 */

export interface NewVisit {
  slotStartsAt: Date;
  /** 1 to 5, each once. */
  roomIds: readonly string[];
  /** The email is proven. */
  contact: BookingContact;
  note: string | null;
  consentAt: Date;
  emailVerifiedAt: Date;
}

const ADMIN = (userId: string): AuditActor => ({ kind: 'ADMIN', userId });
const about = (id: string) => ({ entity: 'visit', entityId: id }) as const;

/** AC-55. Lock the email first. `except`: the visit that is to move. */
async function assertNoUpcomingVisit(
  tx: Transaction,
  email: string,
  except?: string,
): Promise<void> {
  const [upcoming] = await tx
    .select({ id: visits.id })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(
      and(
        eq(sql`lower(${visits.contactEmail})`, email),
        isUpcoming,
        except === undefined ? undefined : ne(visits.id, except),
      ),
    )
    .limit(1);
  if (upcoming) throw activeVisitExists();
}

/** Those of the rooms that are not archived or deleted. They stay so until `tx` ends. */
async function keepLiveRooms(tx: Transaction, ids: readonly string[]): Promise<string[]> {
  const live = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(inArray(rooms.id, [...ids]), isNull(rooms.archivedAt)))
    .orderBy(asc(rooms.id))
    .for('key share');
  return live.map(({ id }) => id);
}

/**
 * Creates a REQUESTED visit for a proven email. Rooms had to be AVAILABLE when the form was sent
 * (G26, intake.ts). One that is booked by now stays in the visit; one that is archived or deleted
 * is left out, and the visit goes on with the others.
 *
 * Throws, in this order: CONTACT_BLOCKED, ACTIVE_VISIT_EXISTS, SLOT_FULL (also for a slot that is
 * no longer on offer) or ROOM_NOT_AVAILABLE (no room is left). Then `tx` has to be rolled back; a
 * caller that goes on needs an inner transaction.
 */
export async function createVisit(tx: Transaction, visit: NewVisit): Promise<{ id: string }> {
  const { slotStartsAt, note, consentAt, emailVerifiedAt } = visit;
  const email = normalizeEmail(visit.contact.email);
  if (email === null) throw invalid('contactEmail', 'อีเมลไม่ถูกต้อง');
  const phone = normalizePhone(visit.contact.phone);
  if (phone === null) throw invalid('contactPhone', 'เบอร์โทรไม่ถูกต้อง');

  await lockEmail(tx, email);
  await assertNotBlocked(tx, { email, phone });
  await assertNoUpcomingVisit(tx, email);
  const slotId = await takePlace(tx, slotStartsAt);
  const roomIds = await keepLiveRooms(tx, visit.roomIds);
  if (roomIds.length === 0) throw roomsNotAvailable();

  const [created] = await tx
    .insert(visits)
    .values({
      slotId,
      contactName: visit.contact.name,
      contactEmail: email,
      contactPhone: phone,
      note,
      consentAt,
      emailVerifiedAt,
    })
    .returning({ id: visits.id });
  const { id } = orNotFound(created);
  await tx.insert(visitRooms).values(roomIds.map((roomId) => ({ visitId: id, roomId })));
  await recordAudit(
    tx,
    { kind: 'BOOKER' },
    { action: 'VISIT_CREATED', ...about(id), data: { slotId, roomIds } },
  );
  await recordEvent(tx, { type: 'VISIT_CREATED', ...about(id) });
  return { id };
}

/** Throws NOT_FOUND or INVALID_TRANSITION. */
export async function confirmVisit(db: Database, adminId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const visit = await lockOpenVisit(tx, eq(visits.id, id));
    if (visit.status !== 'REQUESTED') throw wrongStatus(visit.status);
    if (visit.isOver) {
      throw wrongTime('รอบนัดนี้ผ่านไปแล้ว ให้บันทึกผล เลื่อนนัด หรือยกเลิกนัดแทน');
    }
    await tx
      .update(visits)
      .set({ status: 'CONFIRMED', decidedBy: adminId, decidedAt: sql`now()` })
      .where(eq(visits.id, id));
    await recordAudit(tx, ADMIN(adminId), { action: 'VISIT_CONFIRMED', ...about(id) });
    await recordEvent(tx, { type: 'VISIT_CONFIRMED', ...about(id), actorUserId: adminId });
  });
}

/**
 * Moves a visit to another slot on offer, which confirms it too. One whose slot is over can be moved
 * as well, unless the visitor has another upcoming visit by now. Throws NOT_FOUND,
 * INVALID_TRANSITION, VALIDATION (the slot it is in), ACTIVE_VISIT_EXISTS or SLOT_FULL.
 */
export async function rescheduleVisit(
  db: Database,
  adminId: string,
  id: string,
  startsAt: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ email: visits.contactEmail })
      .from(visits)
      .where(eq(visits.id, id));
    const email = orNotFound(found).email.toLowerCase();
    await lockEmail(tx, email);
    // Only this function changes the slot of a visit, and it has the email: the slot stays.
    const [before] = await tx
      .select({ status: visits.status, slotId: visits.slotId, startsAt: visitSlots.startsAt })
      .from(visits)
      .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
      .where(eq(visits.id, id));
    const { slotId: fromSlotId, startsAt: from, status } = orNotFound(before);
    if (status !== 'REQUESTED' && status !== 'CONFIRMED') throw wrongStatus(status);
    if (from.getTime() === startsAt.getTime()) {
      throw invalid('slotStartsAt', 'นัดนี้อยู่ในรอบนี้อยู่แล้ว กรุณาเลือกรอบอื่น');
    }
    await assertNoUpcomingVisit(tx, email, id);
    const toSlotId = await takePlace(tx, startsAt, {
      visitId: id,
      from: { id: fromSlotId, startsAt: from },
    });
    // It may have been cancelled during the wait.
    await lockOpenVisit(tx, eq(visits.id, id));
    await tx
      .update(visits)
      .set({
        slotId: toSlotId,
        rescheduledFrom: from,
        status: 'CONFIRMED',
        decidedBy: adminId,
        decidedAt: sql`now()`,
      })
      .where(eq(visits.id, id));
    await recordAudit(tx, ADMIN(adminId), {
      action: 'VISIT_RESCHEDULED',
      ...about(id),
      data: { fromSlotId, toSlotId },
    });
    await recordEvent(tx, { type: 'VISIT_RESCHEDULED', ...about(id), actorUserId: adminId });
  });
}

/** Throws VALIDATION without a reason, NOT_FOUND or INVALID_TRANSITION. */
export async function cancelVisit(
  db: Database,
  adminId: string,
  id: string,
  typedReason: string,
): Promise<void> {
  const cancelReason = requireReason(typedReason);
  await db.transaction(async (tx) => {
    await lockOpenVisit(tx, eq(visits.id, id));
    await tx
      .update(visits)
      .set({ status: 'CANCELLED', cancelReason, cancelledBy: 'ADMIN', cancelledAt: sql`now()` })
      .where(eq(visits.id, id));
    await revokeForItem(tx, { visitId: id });
    await recordAudit(tx, ADMIN(adminId), { action: 'VISIT_CANCELLED', ...about(id) });
    await recordEvent(tx, { type: 'VISIT_CANCELLED_BY_ADMIN', ...about(id), actorUserId: adminId });
  });
}

/**
 * AC-55. Until the slot starts: afterwards it would be a way around NO_SHOW. Throws NOT_FOUND for a
 * visit that is not theirs, or INVALID_TRANSITION.
 */
export async function cancelVisitByBooker(db: Database, booker: Booker, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { hasStarted } = await lockOpenVisit(tx, ownVisits(booker, id));
    if (hasStarted) throw wrongTime('ถึงเวลานัดแล้ว จึงยกเลิกเองไม่ได้ กรุณาติดต่อหอพัก');
    await tx
      .update(visits)
      .set({ status: 'CANCELLED', cancelledBy: 'BOOKER', cancelledAt: sql`now()` })
      .where(eq(visits.id, id));
    await revokeForItem(tx, { visitId: id });
    await recordAudit(tx, { kind: 'BOOKER' }, { action: 'VISIT_CANCELLED', ...about(id) });
    await recordEvent(tx, { type: 'VISIT_CANCELLED_BY_BOOKER', ...about(id) });
  });
}

/**
 * Whether the visitor came; also for a visit nobody confirmed (G26). It is final, and nobody is
 * told. Throws NOT_FOUND, or INVALID_TRANSITION also before the slot starts.
 */
export async function markOutcome(
  db: Database,
  adminId: string,
  id: string,
  outcome: 'ATTENDED' | 'NO_SHOW',
): Promise<void> {
  await db.transaction(async (tx) => {
    const { hasStarted } = await lockOpenVisit(tx, eq(visits.id, id));
    if (!hasStarted) throw wrongTime('บันทึกผลได้เมื่อถึงเวลานัดแล้วเท่านั้น');
    await tx
      .update(visits)
      .set({ status: outcome, outcomeMarkedBy: adminId, outcomeMarkedAt: sql`now()` })
      .where(eq(visits.id, id));
    await revokeForItem(tx, { visitId: id });
    await recordAudit(tx, ADMIN(adminId), { action: `VISIT_${outcome}`, ...about(id) });
  });
}
