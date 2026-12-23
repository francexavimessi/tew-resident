import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { isSha256Hex, primaryId, timestamps, timestamptz } from './columns';
import { verificationPurpose } from './enums';
import { files } from './files';

/**
 * Requests that wait for the booker to confirm their email (AC-46). The form data stays in
 * `payload` until then; nothing is booked before. Rows not confirmed within 24 hours are deleted
 * with their slip (AC-48).
 *
 * The code and the link token are created when the email is sent, and each email replaces them, so
 * both are NULL before the first one. A decoy (R16) never gets an email.
 */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    id: primaryId(),
    purpose: verificationPurpose('purpose').notNull(),
    /** Normalized (trim + lowercase) by the app before it is stored. */
    email: text('email').notNull(),
    /** Personal data: the submitted form. NULL once used, and for LOOKUP. */
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    depositSlipFileId: uuid('deposit_slip_file_id').references(() => files.id, {
      onDelete: 'set null',
    }),
    /** HMAC-SHA256 of the 6-digit code, keyed with AUTH_HMAC_KEY: a plain hash could be guessed. */
    codeHmac: text('code_hmac'),
    codeExpiresAt: timestamptz('code_expires_at'),
    /** SHA-256 of the random token in the link. */
    linkTokenHash: text('link_token_hash'),
    linkExpiresAt: timestamptz('link_expires_at'),
    /** Wrong codes since the last email; at 5 the code is locked. */
    failedAttempts: integer('failed_attempts').notNull().default(0),
    sendsCount: integer('sends_count').notNull().default(0),
    lastSentAt: timestamptz('last_sent_at'),
    verifiedAt: timestamptz('verified_at'),
    consumedAt: timestamptz('consumed_at'),
    /** What came of the request, for example BOOKING_CREATED or ROOM_NOT_AVAILABLE. */
    outcome: text('outcome'),
    isDecoy: boolean('is_decoy').notNull().default(false),
    /** HMAC-SHA256 of the IP address that sent the request. */
    ipHmac: text('ip_hmac').notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('email_verifications_link_token_hash_uq').on(t.linkTokenHash),
    index('email_verifications_unconsumed_created_at_idx')
      .on(t.createdAt)
      .where(sql`${t.consumedAt} IS NULL`),
    check('email_verifications_failed_attempts_ck', sql`${t.failedAttempts} BETWEEN 0 AND 5`),
    check('email_verifications_sends_count_ck', sql`${t.sendsCount} >= 0`),
    check('email_verifications_code_hmac_ck', isSha256Hex(t.codeHmac)),
    check('email_verifications_link_token_hash_ck', isSha256Hex(t.linkTokenHash)),
    check('email_verifications_ip_hmac_ck', isSha256Hex(t.ipHmac)),
    // `expires_at > now()` is NULL without an expiry, and code that tests the opposite would let
    // such a code or link live forever.
    check(
      'email_verifications_code_expiry_ck',
      sql`${t.codeHmac} IS NULL OR ${t.codeExpiresAt} IS NOT NULL`,
    ),
    check(
      'email_verifications_link_expiry_ck',
      sql`${t.linkTokenHash} IS NULL OR ${t.linkExpiresAt} IS NOT NULL`,
    ),
    check(
      'email_verifications_consumed_payload_ck',
      sql`${t.consumedAt} IS NULL OR ${t.payload} IS NULL`,
    ),
  ],
);
