import { ROOM_STATUSES } from '@tew-resident/shared/room-status';
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Enums of migrations 0000 and 0002 (plan A3). Values are only ever added (ALTER TYPE ... ADD
 * VALUE in a later migration), never renamed or removed, so an older app image keeps working after
 * rollback.
 */

/** No role for bookers: they have no account. */
export const userRole = pgEnum('user_role', ['RESIDENT', 'ADMIN']);

/** Type of `room_status_view.status`. Never stored in a table (R3). Same values as the web uses. */
export const roomStatus = pgEnum('room_status', ROOM_STATUSES);

export const bookingStatus = pgEnum('booking_status', [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
  'CHECKED_IN',
]);

/** WEB: booker after email verification; ADMIN: created for a customer; VISIT: "book now" after a viewing. */
export const bookingSource = pgEnum('booking_source', ['WEB', 'ADMIN', 'VISIT']);

export const actorKind = pgEnum('actor_kind', ['BOOKER', 'ADMIN', 'SYSTEM']);

export const tenancyStatus = pgEnum('tenancy_status', ['ACTIVE', 'ENDED']);

/**
 * ROOM_PHOTO also covers room-type photos and floor plans. Migration 0002 added PAYMENT_QR; no
 * migration that can run in the same transaction as 0002 may use that value (Postgres refuses it).
 */
export const fileKind = pgEnum('file_kind', [
  'ROOM_PHOTO',
  'DORM_IMAGE',
  'DEPOSIT_SLIP',
  'PAYMENT_SLIP',
  'MAINTENANCE_PHOTO',
  'PAYMENT_QR',
]);

export const photoCategory = pgEnum('photo_category', ['ROOM', 'BATHROOM', 'VIEW', 'COMMON_AREA']);

// Migration 0002

/** What a booker confirms by email. LOOKUP: "show my bookings" at /my/bookings. */
export const verificationPurpose = pgEnum('verification_purpose', ['BOOKING', 'VISIT', 'LOOKUP']);

/** EMAIL: every item of the verified email. ITEM: the one item of a manage link (R15). */
export const bookerScope = pgEnum('booker_scope', ['EMAIL', 'ITEM']);

/** SET: first password, 72 hours. RESET: 30 minutes. */
export const passwordTokenPurpose = pgEnum('password_token_purpose', ['SET', 'RESET']);

export const blockKind = pgEnum('block_kind', ['EMAIL', 'PHONE']);

export const visitStatus = pgEnum('visit_status', [
  'REQUESTED',
  'CONFIRMED',
  'ATTENDED',
  'NO_SHOW',
  'CANCELLED',
]);

export const rateKind = pgEnum('rate_kind', [
  'LOGIN_FAIL',
  'RESET_REQUEST',
  'BOOKING_REQUEST',
  'VISIT_REQUEST',
  'LOOKUP_REQUEST',
  'CODE_SENT',
]);

/** SKIPPED: nothing to send, for example the verification email of a decoy (R16). */
export const deliveryStatus = pgEnum('delivery_status', ['PENDING', 'SENT', 'FAILED', 'SKIPPED']);

/** Which channels an event goes to is decided in code (T16). */
export const notificationEventType = pgEnum('notification_event_type', [
  // To admins
  'BOOKING_CREATED',
  'BOOKING_CANCELLED_BY_BOOKER',
  'DEPOSIT_SLIP_UPLOADED',
  'VISIT_CREATED',
  'VISIT_CANCELLED_BY_BOOKER',
  'MAIL_CAP_REACHED',
  'BILL_SLIP_UPLOADED',
  'MAINTENANCE_CREATED',
  // To the booker
  'BOOKING_APPROVED',
  'BOOKING_REJECTED',
  'BOOKING_CANCELLED_BY_ADMIN',
  'BOOKING_EXPIRED',
  'VISIT_CONFIRMED',
  'VISIT_RESCHEDULED',
  'VISIT_CANCELLED_BY_ADMIN',
  // System
  'EMAIL_VERIFICATION_REQUESTED',
  'PASSWORD_RESET_REQUESTED',
  'RESIDENT_ACCOUNT_READY',
]);

/** Booking statuses that hold a room and count towards "one active booking per email". */
export const ACTIVE_BOOKING_STATUSES = ['PENDING', 'APPROVED'] as const;

/** Visit statuses that take a place in their slot; until its end, "one upcoming visit per email". */
export const ACTIVE_VISIT_STATUSES = ['REQUESTED', 'CONFIRMED'] as const;
