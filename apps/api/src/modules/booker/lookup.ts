import { BOOKER_HISTORY_DAYS } from '@tew-resident/shared/booking-rules';
import { type AnyColumn, type SQL, sql } from 'drizzle-orm';

import { bookings, visits } from '../../db/schema';

const isRecent = (createdAt: AnyColumn): SQL =>
  sql`${createdAt} > now() - make_interval(days => ${BOOKER_HISTORY_DAYS})`;

/**
 * What a booker still sees at /my/bookings (G21): the last 180 days, and a booking for as long as
 * it is active. The list (items.ts) uses the same two conditions as the lookup.
 */
export const isListedBooking: SQL = sql`(${isRecent(bookings.createdAt)}
  OR ${bookings.status} IN ('PENDING', 'APPROVED'))`;
export const isListedVisit: SQL = isRecent(visits.createdAt);

/**
 * True for an email with nothing to show, whose lookup becomes a decoy (AC-48, R16). It is part of
 * the statement that stores the request, so both kinds of email take the same queries.
 */
export const hasNoItems = (email: string): SQL<boolean> => sql<boolean>`NOT (
  EXISTS (SELECT 1 FROM ${bookings} WHERE lower(${bookings.contactEmail}) = ${email} AND ${isListedBooking})
  OR EXISTS (SELECT 1 FROM ${visits} WHERE lower(${visits.contactEmail}) = ${email} AND ${isListedVisit}))`;
