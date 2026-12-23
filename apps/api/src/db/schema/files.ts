import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { primaryId, timestamps } from './columns';
import { fileKind } from './enums';
import { users } from './users';

/** Upload limit in bytes (5 MiB, AC-22). The media pipeline (T3) enforces it before writing a row. */
export const MAX_UPLOAD_BYTES = 5_242_880;

/**
 * Uploaded files. The original is never kept (AC-40/R13): `storage_key` is the prefix of every
 * stored variant, and `variants` lists them. Who may open a file is decided per kind by the access
 * resolver (A4), not here.
 */
export const files = pgTable(
  'files',
  {
    id: primaryId(),
    kind: fileKind('kind').notNull(),
    /** Required for files tied to an account (bill slips, maintenance photos), see files_owner_ck. */
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'restrict' }),
    storageKey: text('storage_key').notNull(),
    mime: text('mime').notNull(),
    /** Size of the upload as received. */
    sizeBytes: integer('size_bytes').notNull(),
    /** Lowercase hex SHA-256 of the upload as received. */
    sha256: text('sha256').notNull(),
    width: integer('width'),
    height: integer('height'),
    variants: text('variants')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('files_storage_key_uq').on(t.storageKey),
    check(
      'files_size_bytes_ck',
      sql`${t.sizeBytes} BETWEEN 1 AND ${sql.raw(String(MAX_UPLOAD_BYTES))}`,
    ),
    check('files_sha256_ck', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'files_dimensions_ck',
      sql`(${t.width} IS NULL OR ${t.width} > 0) AND (${t.height} IS NULL OR ${t.height} > 0)`,
    ),
    // Written as NOT IN so PAYMENT_QR (ownerless, added in 0002) needed no change here. Deposit
    // slips belong to a booker, who has no account, so they have no owner either.
    check(
      'files_owner_ck',
      sql`${t.kind} NOT IN ('PAYMENT_SLIP', 'MAINTENANCE_PHOTO') OR ${t.ownerUserId} IS NOT NULL`,
    ),
  ],
);
