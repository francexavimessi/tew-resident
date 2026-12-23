import { ROOM_STATUSES } from '@tew-resident/shared/room-status';
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Enums of migration 0000 (plan A3). Values are only ever added (ALTER TYPE ... ADD VALUE in a
 * later migration), never renamed or removed, so an older app image keeps working after rollback.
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

/** ROOM_PHOTO also covers room-type photos and floor plans. Migration 0002 adds PAYMENT_QR. */
export const fileKind = pgEnum('file_kind', [
  'ROOM_PHOTO',
  'DORM_IMAGE',
  'DEPOSIT_SLIP',
  'PAYMENT_SLIP',
  'MAINTENANCE_PHOTO',
]);

export const photoCategory = pgEnum('photo_category', ['ROOM', 'BATHROOM', 'VIEW', 'COMMON_AREA']);

/** Booking statuses that hold a room and count towards "one active booking per email". */
export const ACTIVE_BOOKING_STATUSES = ['PENDING', 'APPROVED'] as const;
