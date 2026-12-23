import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { bookings } from './bookings';
import { primaryId, timestamps, timestamptz } from './columns';
import { actorKind, visitStatus } from './enums';
import { rooms } from './rooms';
import { users } from './users';

/** Weekly hours in which viewings are accepted, in Asia/Bangkok. A day can have several rows. */
export const visitHours = pgTable(
  'visit_hours',
  {
    id: primaryId(),
    /** 0 is Sunday. */
    weekday: smallint('weekday').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    ...timestamps(),
  },
  (t) => [
    check('visit_hours_weekday_ck', sql`${t.weekday} BETWEEN 0 AND 6`),
    check('visit_hours_times_ck', sql`${t.endTime} > ${t.startTime}`),
  ],
);

/** Days without viewings, in Asia/Bangkok. */
export const visitClosures = pgTable(
  'visit_closures',
  {
    id: primaryId(),
    date: date('date', { mode: 'string' }).notNull(),
    note: text('note'),
    ...timestamps(),
  },
  (t) => [uniqueIndex('visit_closures_date_uq').on(t.date)],
);

/**
 * A slot gets its row when someone first asks for it. The row is what a transaction locks to count
 * the visits of the slot against `settings.visit_capacity_per_slot` (AC-54).
 */
export const visitSlots = pgTable(
  'visit_slots',
  {
    id: primaryId(),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('visit_slots_starts_at_uq').on(t.startsAt),
    check('visit_slots_times_ck', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * Viewings. Like bookings they carry the contact details, since visitors have no account. A visit
 * never changes a room's status (AC-55). "One upcoming visit per email" depends on the time, which
 * an index cannot, so the service enforces it under an advisory lock (plan A3).
 */
export const visits = pgTable(
  'visits',
  {
    id: primaryId(),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => visitSlots.id, { onDelete: 'restrict' }),
    /** The start it had before an admin last moved it; the email about that shows both times. */
    rescheduledFrom: timestamptz('rescheduled_from'),
    status: visitStatus('status').notNull().default('REQUESTED'),
    contactName: text('contact_name').notNull(),
    /** Normalized (trim + lowercase) by the app before it is stored. */
    contactEmail: text('contact_email').notNull(),
    /** Normalized `0XXXXXXXXX`. */
    contactPhone: text('contact_phone').notNull(),
    /** Written by the visitor. */
    note: text('note'),
    consentAt: timestamptz('consent_at').notNull(),
    emailVerifiedAt: timestamptz('email_verified_at').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamptz('decided_at'),
    cancelReason: text('cancel_reason'),
    cancelledBy: actorKind('cancelled_by'),
    cancelledAt: timestamptz('cancelled_at'),
    /** Who recorded ATTENDED or NO_SHOW. */
    outcomeMarkedBy: uuid('outcome_marked_by').references(() => users.id, { onDelete: 'restrict' }),
    outcomeMarkedAt: timestamptz('outcome_marked_at'),
    /** The booking made from this visit ("book now"); that booking's `visit_id` points back. */
    bookingId: uuid('booking_id').references((): AnyPgColumn => bookings.id, {
      onDelete: 'restrict',
    }),
    ...timestamps(),
  },
  (t) => [
    index('visits_contact_email_idx').on(sql`lower(${t.contactEmail})`),
    index('visits_contact_phone_idx').on(t.contactPhone),
    index('visits_active_slot_id_idx')
      .on(t.slotId)
      .where(sql`${t.status} IN ('REQUESTED', 'CONFIRMED')`),
    check('visits_contact_phone_ck', sql`${t.contactPhone} ~ '^0[0-9]{9}$'`),
  ],
);

/**
 * Rooms to look at, 1 to 5 per visit (checked in the service). RESTRICT: a room with a visit in its
 * history is archived, not deleted (AC-39).
 */
export const visitRooms = pgTable(
  'visit_rooms',
  {
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visits.id, { onDelete: 'cascade' }),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ name: 'visit_rooms_pk', columns: [t.visitId, t.roomId] }),
    index('visit_rooms_room_id_idx').on(t.roomId),
  ],
);
