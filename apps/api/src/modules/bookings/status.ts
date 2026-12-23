import { type SQL, sql } from 'drizzle-orm';

import { bookings } from '../../db/schema';
import type { BookingStatus } from './errors';

/**
 * The status people see: EXPIRED from the moment the hold ends, whether or not the sweep has
 * recorded it. The room is free from then on too (room_status_view). Lists, filters, details and
 * the contact history all use it.
 */
export const statusNow: SQL<BookingStatus> = sql<BookingStatus>`(CASE
  WHEN ${bookings.status} = 'PENDING' AND ${bookings.holdExpiresAt} <= now() THEN 'EXPIRED'
  ELSE ${bookings.status} END)`;
