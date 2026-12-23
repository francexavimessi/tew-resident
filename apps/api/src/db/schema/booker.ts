import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { bookings } from './bookings';
import { isSha256Hex, primaryId, timestamps, timestamptz } from './columns';
import { bookerScope } from './enums';
import { visits } from './visits';

/**
 * Sessions of bookers, who have no account. The id is the SHA-256 of the cookie's random token.
 * EMAIL scope (2 hours) sees every item of the email; ITEM scope (24 hours) sees only its booking
 * or visit (R15).
 */
export const bookerSessions = pgTable(
  'booker_sessions',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    scope: bookerScope('scope').notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'cascade' }),
    visitId: uuid('visit_id').references(() => visits.id, { onDelete: 'cascade' }),
    expiresAt: timestamptz('expires_at').notNull(),
    ...timestamps(),
  },
  (t) => [
    index('booker_sessions_booking_id_idx').on(t.bookingId),
    index('booker_sessions_visit_id_idx').on(t.visitId),
    check('booker_sessions_id_ck', isSha256Hex(t.id)),
    check(
      'booker_sessions_scope_ck',
      sql`(${t.scope} = 'EMAIL' AND num_nonnulls(${t.bookingId}, ${t.visitId}) = 0) OR (${t.scope} = 'ITEM' AND num_nonnulls(${t.bookingId}, ${t.visitId}) = 1)`,
    ),
  ],
);

/**
 * "Manage" links in emails to bookers, each for one booking or visit. Every email has its own
 * token. They are revoked when the item reaches a final status (AC-47).
 */
export const manageTokens = pgTable(
  'manage_tokens',
  {
    id: primaryId(),
    /** SHA-256 of the random token in the link. */
    tokenHash: text('token_hash').notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'cascade' }),
    visitId: uuid('visit_id').references(() => visits.id, { onDelete: 'cascade' }),
    revokedAt: timestamptz('revoked_at'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('manage_tokens_token_hash_uq').on(t.tokenHash),
    index('manage_tokens_booking_id_idx').on(t.bookingId),
    index('manage_tokens_visit_id_idx').on(t.visitId),
    check('manage_tokens_token_hash_ck', isSha256Hex(t.tokenHash)),
    check('manage_tokens_target_ck', sql`num_nonnulls(${t.bookingId}, ${t.visitId}) = 1`),
  ],
);
