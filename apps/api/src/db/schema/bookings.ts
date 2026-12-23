import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { primaryId, timestamps, timestamptz } from './columns';
import { actorKind, bookingSource, bookingStatus } from './enums';
import { files } from './files';
import { rooms } from './rooms';
import { users } from './users';
import { visits } from './visits';

/**
 * Bookings carry the booker's contact details instead of a user id: bookers have no account.
 *
 * Enforced here rather than in code (R1, AC-10, AC-11):
 * - a room has at most one active (PENDING or APPROVED) booking,
 * - an email, compared case-insensitively, has at most one active booking.
 * Other rules: a REJECTED booking has a reason; an ADMIN booking names the admin; every other
 * booking was consented to and email-verified. History is never deleted with its room (RESTRICT).
 */
export const bookings = pgTable(
  'bookings',
  {
    id: primaryId(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    status: bookingStatus('status').notNull().default('PENDING'),
    source: bookingSource('source').notNull(),
    /** Business date in Asia/Bangkok. */
    moveInDate: date('move_in_date', { mode: 'string' }).notNull(),
    contactName: text('contact_name').notNull(),
    /** Normalized (trim + lowercase) by the app before it is stored. */
    contactEmail: text('contact_email').notNull(),
    /** Normalized `0XXXXXXXXX`. */
    contactPhone: text('contact_phone').notNull(),
    /** Optional unless the admin turns on "deposit slip required" (AC-52). */
    depositSlipFileId: uuid('deposit_slip_file_id').references(() => files.id, {
      onDelete: 'restrict',
    }),
    quotedRentSatang: integer('quoted_rent_satang').notNull(),
    quotedDepositSatang: integer('quoted_deposit_satang').notNull(),
    /** A PENDING booking holds its room only until this time (database clock). */
    holdExpiresAt: timestamptz('hold_expires_at'),
    consentAt: timestamptz('consent_at'),
    emailVerifiedAt: timestamptz('email_verified_at'),
    createdByAdminId: uuid('created_by_admin_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** Booking made from a viewing ("book now"). Foreign key: bookings_visit_fk. */
    visitId: uuid('visit_id'),
    adminNote: text('admin_note'),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamptz('decided_at'),
    rejectReason: text('reject_reason'),
    cancelReason: text('cancel_reason'),
    cancelledBy: actorKind('cancelled_by'),
    cancelledAt: timestamptz('cancelled_at'),
    expiredAt: timestamptz('expired_at'),
    checkedInAt: timestamptz('checked_in_at'),
    ...timestamps(),
  },
  (t) => [
    // Added by migration 0002, together with the visits table.
    foreignKey({ name: 'bookings_visit_fk', columns: [t.visitId], foreignColumns: [visits.id] }),
    uniqueIndex('bookings_one_active_per_room_uq')
      .on(t.roomId)
      .where(sql`${t.status} IN ('PENDING', 'APPROVED')`),
    uniqueIndex('bookings_one_active_per_email_uq')
      .on(sql`lower(${t.contactEmail})`)
      .where(sql`${t.status} IN ('PENDING', 'APPROVED')`),
    index('bookings_room_id_idx').on(t.roomId),
    // Contact history, cooldown and /my/bookings read bookings in every status; the unique index
    // above covers active ones only.
    index('bookings_contact_email_idx').on(sql`lower(${t.contactEmail})`),
    index('bookings_contact_phone_idx').on(t.contactPhone),
    check(
      'bookings_reject_reason_ck',
      sql`${t.status} <> 'REJECTED' OR ${t.rejectReason} IS NOT NULL`,
    ),
    check(
      'bookings_admin_source_ck',
      sql`${t.source} <> 'ADMIN' OR ${t.createdByAdminId} IS NOT NULL`,
    ),
    check(
      'bookings_guest_verified_ck',
      sql`${t.source} = 'ADMIN' OR (${t.consentAt} IS NOT NULL AND ${t.emailVerifiedAt} IS NOT NULL)`,
    ),
    // Without a hold time a PENDING booking would block its room in the unique index above while
    // room_status_view shows the room as AVAILABLE, and lazy expiry would never pick it up.
    check(
      'bookings_pending_hold_ck',
      sql`${t.status} <> 'PENDING' OR ${t.holdExpiresAt} IS NOT NULL`,
    ),
    check('bookings_contact_phone_ck', sql`${t.contactPhone} ~ '^0[0-9]{9}$'`),
    check('bookings_quoted_rent_satang_ck', sql`${t.quotedRentSatang} >= 0`),
    check('bookings_quoted_deposit_satang_ck', sql`${t.quotedDepositSatang} >= 0`),
  ],
);
