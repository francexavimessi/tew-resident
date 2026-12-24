import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import { MAX_NEXT_SLOTS } from '@tew-resident/shared/schemas/visit-slots';
import type {
  AdminVisitSchedule,
  ScheduleIssue,
  VisitScheduleChanges,
} from '@tew-resident/shared/schemas/visits';
import {
  bangkokDayOf,
  rangeShorterThanSlot,
  type VisitSchedule,
  visitSlotAt,
  visitSlots as slotsOf,
  type VisitSlotTimes,
  weekdayOf,
} from '@tew-resident/shared/visit-slots';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import { type Database, type Queryable, queryAll } from '../../db/client';
import { lockVisitSchedule } from '../../db/lock-order';
import {
  ACTIVE_VISIT_STATUSES,
  settings,
  visitClosures,
  visitHours,
  visits,
  visitSlots,
} from '../../db/schema';
import { orNotFound } from '../../http/errors';
import { fieldsOf, recordAudit } from '../audit/log';
import { invalid } from '../bookings/errors';
import { slotUnavailable } from './errors';

/**
 * When viewings are possible (AC-54). The slots on offer are computed from the schedule each time
 * (shared/visit-slots.ts); `visit_slots` has a row only for slots that somebody chose.
 *
 * Changing the schedule never touches a visit. Those it no longer fits are listed with it
 * (`affectedVisits`) and marked in the lists of the back office, until an admin moves or cancels
 * them. They still count: after a change of the grid a visit takes a place in every slot it
 * overlaps, so the dorm never has more people at once than it allows. A slot that somebody chose
 * when slots were longer keeps its end until nobody is in it, also for those who join.
 */

export interface ScheduleNow {
  schedule: VisitSchedule;
  /** The clock of the database. */
  now: Date;
}

/** One statement, so its parts always belong together. */
export async function readSchedule(db: Queryable): Promise<ScheduleNow> {
  const time = (column: typeof visitHours.startTime | typeof visitHours.endTime) =>
    sql`to_char(${column}, 'HH24:MI')`;
  const [row] = await db
    .select({
      visitsEnabled: settings.visitsEnabled,
      slotMinutes: settings.visitSlotMinutes,
      capacityPerSlot: settings.visitCapacityPerSlot,
      horizonDays: settings.visitHorizonDays,
      hours: sql<VisitSchedule['hours']>`(
        SELECT coalesce(json_agg(json_build_object(
            'weekday', ${visitHours.weekday},
            'startTime', ${time(visitHours.startTime)},
            'endTime', ${time(visitHours.endTime)}
          ) ORDER BY ${visitHours.weekday}, ${visitHours.startTime}), '[]')
        FROM ${visitHours})`,
      closures: sql<VisitSchedule['closures']>`(
        SELECT coalesce(json_agg(json_build_object(
            'date', to_char(${visitClosures.date}, 'YYYY-MM-DD'),
            'note', ${visitClosures.note}
          ) ORDER BY ${visitClosures.date}), '[]')
        FROM ${visitClosures})`,
      now: sql`${currentTime}`.mapWith(settings.createdAt),
    })
    .from(settings)
    .where(eq(settings.id, 1));
  const { now, ...schedule } = orNotFound(row);
  return { schedule, now };
}

/** REQUESTED or CONFIRMED, and the slot is not over: at its very end it is. */
export const isUpcoming = and(
  inArray(visits.status, [...ACTIVE_VISIT_STATUSES]),
  gt(visitSlots.endsAt, currentTime),
);

const readUpcoming = (db: Queryable) =>
  db
    .select({
      id: visits.id,
      status: visits.status,
      contactName: visits.contactName,
      startsAt: visitSlots.startsAt,
      endsAt: visitSlots.endsAt,
    })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(isUpcoming)
    .orderBy(asc(visitSlots.startsAt), asc(visits.createdAt), asc(visits.id));

const overlap = (a: VisitSlotTimes, b: VisitSlotTimes) =>
  a.startsAt < b.endsAt && b.startsAt < a.endsAt;

/**
 * How long somebody who takes this slot now is there: a row that was made for longer slots keeps
 * its end as long as somebody is in it (place.ts).
 */
const withReach = (slot: VisitSlotTimes, upcoming: readonly VisitSlotTimes[]): VisitSlotTimes => ({
  startsAt: slot.startsAt,
  endsAt: upcoming.reduce(
    (end, visit) =>
      visit.startsAt.getTime() === slot.startsAt.getTime() && visit.endsAt > end
        ? visit.endsAt
        : end,
    slot.endsAt,
  ),
});

/**
 * The slots on offer with the places left, for people to choose from: nothing is promised. The end
 * is that of a visit made now, which can be later than the length of the slots says (`withReach`).
 */
export async function listSlots(
  db: Queryable,
  days: { from?: string; to?: string } = {},
): Promise<VisitSlot[]> {
  const [{ schedule, now }, upcoming] = await queryAll<
    [ScheduleNow, Awaited<ReturnType<typeof readUpcoming>>]
  >(
    db,
    () => readSchedule(db),
    () => readUpcoming(db),
  );
  return slotsOf(schedule, now, days).map((slot) => {
    const stay = withReach(slot, upcoming);
    const present = upcoming.filter((visit) => overlap(visit, stay)).length;
    return {
      startsAt: stay.startsAt.toISOString(),
      endsAt: stay.endsAt.toISOString(),
      remaining: Math.max(0, schedule.capacityPerSlot - present),
    };
  });
}

/** Free slots to have instead of `startsAt`: the next ones, or the nearest before if few follow. */
export async function nextFreeSlots(db: Queryable, startsAt: string): Promise<VisitSlot[]> {
  const free = (await listSlots(db)).filter(({ remaining }) => remaining > 0);
  const isBefore = (slot: VisitSlot) => slot.startsAt < startsAt;
  return [...free.filter((slot) => !isBefore(slot)), ...free.filter(isBefore).reverse()]
    .slice(0, MAX_NEXT_SLOTS)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** The slot that starts then. Throws SLOT_FULL when the schedule has none. */
export function offeredSlot({ schedule, now }: ScheduleNow, startsAt: Date): VisitSlotTimes {
  const slot = visitSlotAt(schedule, now, startsAt);
  if (slot) return slot;
  throw slotUnavailable(schedule.visitsEnabled ? 'NOT_OFFERED' : 'VISITS_OFF');
}

/** Throws SLOT_FULL. Locks nothing: it only saves work that would be in vain. */
export async function assertSlotOpen(db: Queryable, startsAt: string): Promise<void> {
  const slot = (await listSlots(db)).find((each) => each.startsAt === startsAt);
  if (slot === undefined) offeredSlot(await readSchedule(db), new Date(startsAt));
  if (slot?.remaining === 0) throw slotUnavailable('FULL');
}

/** The upcoming visits that no longer fit, by id. */
export function findIssues(
  { visitsEnabled, hours, closures, capacityPerSlot }: VisitSchedule,
  upcoming: readonly ({ id: string } & VisitSlotTimes)[],
): Map<string, ScheduleIssue> {
  const minuteOf = (time: Date) =>
    new Date(time.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);
  const presentAt = (time: Date) =>
    upcoming.filter(({ startsAt, endsAt }) => startsAt <= time && time < endsAt).length;

  const issueOf = (visit: VisitSlotTimes): ScheduleIssue | undefined => {
    if (!visitsEnabled) return 'VISITS_OFF';
    const day = bangkokDayOf(visit.startsAt);
    if (closures.some(({ date }) => date === day)) return 'CLOSED_DAY';
    const [start, end] = [minuteOf(visit.startsAt), minuteOf(visit.endsAt)];
    const isOpen = hours.some(
      ({ weekday, startTime, endTime }) =>
        weekday === weekdayOf(day) && startTime <= start && end <= endTime,
    );
    if (!isOpen) return 'OUTSIDE_HOURS';
    // The most people are there at a moment when some visit starts.
    const isCrowded = upcoming.some(
      ({ startsAt }) =>
        visit.startsAt <= startsAt &&
        startsAt < visit.endsAt &&
        presentAt(startsAt) > capacityPerSlot,
    );
    return isCrowded ? 'OVER_CAPACITY' : undefined;
  };
  return new Map(
    upcoming.flatMap((visit) => {
      const issue = issueOf(visit);
      return issue === undefined ? [] : [[visit.id, issue] as const];
    }),
  );
}

export async function readIssues(db: Queryable): Promise<Map<string, ScheduleIssue>> {
  const { schedule } = await readSchedule(db);
  return findIssues(schedule, await readUpcoming(db));
}

export async function readAdminSchedule(db: Queryable): Promise<AdminVisitSchedule> {
  const { schedule } = await readSchedule(db);
  const upcoming = await readUpcoming(db);
  const issues = findIssues(schedule, upcoming);
  return {
    ...schedule,
    affectedVisits: upcoming.flatMap(({ startsAt, endsAt, ...visit }) => {
      const issue = issues.get(visit.id);
      if (issue === undefined) return [];
      return [{ ...visit, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), issue }];
    }),
  };
}

/** So that two schedules that say the same compare equal. */
const inOrder = ({ hours, closures, ...rest }: VisitScheduleChanges): VisitScheduleChanges => ({
  ...rest,
  ...(hours && {
    hours: hours
      .map(({ weekday, startTime, endTime }) => ({ weekday, startTime, endTime }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime)),
  }),
  ...(closures && {
    closures: closures
      .map(({ date, note }) => ({ date, note }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }),
});

/**
 * Saves the fields that differ, with one audit row that names them. Waits for the visits that are
 * being made, so `readAdminSchedule` afterwards lists every one that no longer fits. Throws
 * VALIDATION for a range that is shorter than one slot.
 */
export async function changeSchedule(
  db: Database,
  adminId: string,
  changes: VisitScheduleChanges,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockVisitSchedule(tx, 'exclusive');
    const { schedule } = await readSchedule(tx);
    const wanted = inOrder(changes);
    const changed = Object.fromEntries(
      Object.entries(wanted).filter(
        ([name, value]) =>
          value !== undefined &&
          JSON.stringify(value) !== JSON.stringify(schedule[name as keyof VisitSchedule]),
      ),
    ) as VisitScheduleChanges;
    const fields = fieldsOf(changed);
    if (fields.length === 0) return;

    const { hours, slotMinutes } = { ...schedule, ...changed };
    const short = rangeShorterThanSlot({ hours, slotMinutes });
    if (short) {
      throw invalid(
        'hours',
        `ช่วง ${short.startTime}–${short.endTime} สั้นกว่าความยาวรอบ ${slotMinutes} นาที`,
      );
    }

    await tx
      .update(settings)
      .set({
        visitsEnabled: changed.visitsEnabled,
        visitSlotMinutes: changed.slotMinutes,
        visitCapacityPerSlot: changed.capacityPerSlot,
        visitHorizonDays: changed.horizonDays,
        updatedAt: sql`now()`,
      })
      .where(eq(settings.id, 1));
    if (changed.hours) {
      await tx.delete(visitHours);
      if (changed.hours.length > 0) await tx.insert(visitHours).values(changed.hours);
    }
    if (changed.closures) {
      await tx.delete(visitClosures);
      if (changed.closures.length > 0) await tx.insert(visitClosures).values(changed.closures);
    }
    await recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      { action: 'VISIT_SCHEDULE_UPDATED', entity: 'settings', data: { fields } },
    );
  });
}
