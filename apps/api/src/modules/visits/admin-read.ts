import type { BookerEmail, ContactStanding } from '@tew-resident/shared/schemas/contacts';
import type {
  AdminVisitDetail,
  AdminVisitItem,
  ScheduleIssue,
  VisitsQuery,
} from '@tew-resident/shared/schemas/visits';
import { addDays } from '@tew-resident/shared/visit-slots';
import { and, asc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { bangkokToday, currentTime } from '../../db/clock';
import { type Queryable, queryAll } from '../../db/client';
import { rooms, roomTypes, users, visitRooms, visits, visitSlots } from '../../db/schema';
import { roomStatusView } from '../../db/views';
import { orNotFound } from '../../http/errors';
import { contactStanding } from '../contacts/standing';
import { latestBookerEmail } from '../notifications/booker-email';
import { readIssues } from './schedule.service';

/** Visits as admins see them, with the whole contact (AC-53, AC-56). */

const DEFAULT_DAYS = 7;

const iso = (time: Date | null) => time?.toISOString() ?? null;

const itemColumns = {
  id: visits.id,
  status: visits.status,
  startsAt: visitSlots.startsAt,
  endsAt: visitSlots.endsAt,
  contactName: visits.contactName,
  contactEmail: visits.contactEmail,
  contactPhone: visits.contactPhone,
  createdAt: visits.createdAt,
};

type Shown = Pick<
  typeof visits.$inferSelect,
  'id' | 'status' | 'contactName' | 'contactEmail' | 'contactPhone' | 'createdAt'
> & { startsAt: Date; endsAt: Date };

const toItem = (
  visit: Shown,
  roomNumbers: string[],
  issues: ReadonlyMap<string, ScheduleIssue>,
): AdminVisitItem => ({
  id: visit.id,
  status: visit.status,
  startsAt: visit.startsAt.toISOString(),
  endsAt: visit.endsAt.toISOString(),
  contact: { name: visit.contactName, email: visit.contactEmail, phone: visit.contactPhone },
  roomNumbers,
  createdAt: visit.createdAt.toISOString(),
  scheduleIssue: issues.get(visit.id) ?? null,
});

export async function listVisits(db: Queryable, query: VisitsQuery): Promise<AdminVisitItem[]> {
  const { status } = query;
  const from =
    query.from ??
    (query.to === undefined ? await bangkokToday(db) : addDays(query.to, 1 - DEFAULT_DAYS));
  const to = query.to ?? addDays(from, DEFAULT_DAYS - 1);
  const midnight = (day: string) => sql`(${day}::date::timestamp AT TIME ZONE 'Asia/Bangkok')`;
  const rows = await db
    .select({
      ...itemColumns,
      roomNumbers: sql<string[]>`ARRAY(
        SELECT ${rooms.number} FROM ${visitRooms}
        INNER JOIN ${rooms} ON ${rooms.id} = ${visitRooms.roomId}
        WHERE ${visitRooms.visitId} = ${visits.id}
        ORDER BY length(${rooms.number}), ${rooms.number})`,
    })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(
      and(
        sql`${visitSlots.startsAt} >= ${midnight(from)}`,
        sql`${visitSlots.startsAt} < ${midnight(addDays(to, 1))}`,
        status === undefined ? undefined : eq(visits.status, status),
      ),
    )
    .orderBy(asc(visitSlots.startsAt), asc(visits.createdAt), asc(visits.id));
  const issues = await readIssues(db);
  return rows.map(({ roomNumbers, ...visit }) => toItem(visit, roomNumbers, issues));
}

const readRooms = (db: Queryable, visitId: string) =>
  db
    .select({
      id: rooms.id,
      number: rooms.number,
      roomTypeName: roomTypes.nameTh,
      status: roomStatusView.status,
    })
    .from(visitRooms)
    .innerJoin(rooms, eq(rooms.id, visitRooms.roomId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    // Without archived rooms.
    .leftJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
    .where(eq(visitRooms.visitId, visitId))
    .orderBy(sql`length(${rooms.number})`, asc(rooms.number));

const deciders = alias(users, 'deciders');
const markers = alias(users, 'markers');

/** Throws NOT_FOUND. */
export async function readVisit(db: Queryable, id: string): Promise<AdminVisitDetail> {
  const [found] = await db
    .select({
      visit: visits,
      startsAt: visitSlots.startsAt,
      endsAt: visitSlots.endsAt,
      hasStarted: sql<boolean>`${visitSlots.startsAt} <= ${currentTime}`,
      decidedBy: { id: deciders.id, fullName: deciders.fullName },
      outcomeMarkedBy: { id: markers.id, fullName: markers.fullName },
    })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .leftJoin(deciders, eq(deciders.id, visits.decidedBy))
    .leftJoin(markers, eq(markers.id, visits.outcomeMarkedBy))
    .where(eq(visits.id, id));
  const { visit, startsAt, endsAt, ...rest } = orNotFound(found);
  const contact = { email: visit.contactEmail.toLowerCase(), phone: visit.contactPhone };
  const [standing, bookerEmail, ofVisit, issues] = await queryAll<
    [
      ContactStanding,
      BookerEmail | null,
      Awaited<ReturnType<typeof readRooms>>,
      Map<string, ScheduleIssue>,
    ]
  >(
    db,
    () => contactStanding(db, contact),
    () => latestBookerEmail(db, 'visit', id),
    () => readRooms(db, id),
    () => readIssues(db),
  );
  return {
    ...toItem(
      { ...visit, startsAt, endsAt },
      ofVisit.map(({ number }) => number),
      issues,
    ),
    hasStarted: rest.hasStarted,
    rescheduledFrom: iso(visit.rescheduledFrom),
    rooms: ofVisit,
    note: visit.note,
    consentAt: visit.consentAt.toISOString(),
    emailVerifiedAt: visit.emailVerifiedAt.toISOString(),
    decidedBy: rest.decidedBy,
    decidedAt: iso(visit.decidedAt),
    cancelReason: visit.cancelReason,
    cancelledBy: visit.cancelledBy,
    cancelledAt: iso(visit.cancelledAt),
    outcomeMarkedBy: rest.outcomeMarkedBy,
    outcomeMarkedAt: iso(visit.outcomeMarkedAt),
    bookingId: visit.bookingId,
    standing,
    bookerEmail,
  };
}
