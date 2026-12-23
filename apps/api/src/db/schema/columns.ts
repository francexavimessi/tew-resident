import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, integer, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Column builders shared by the tables. Each is a function so every table gets its own builder.
 * Column names are written out in snake_case: the SQL in the plan (A3) is the contract.
 */

/** `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`. */
export const primaryId = () => uuid('id').primaryKey().defaultRandom();

export const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * `created_at` and `updated_at`, both set by the database clock. Drizzle sets `updated_at = now()`
 * on every update it builds; raw SQL updates must set it themselves.
 */
export const timestamps = () => ({
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
});

export const sortOrder = () => integer('sort_order').notNull().default(0);

/** Archived rows stay for history and can be restored; NULL means live. */
export const archivedAt = () => timestamptz('archived_at');

/**
 * CHECK expression of a column that holds a SHA-256 or HMAC-SHA256 as lowercase hex. It stops code
 * that forgets to hash: a base64url token, a 6-digit code, an email or an IP address never matches.
 */
export const isSha256Hex = (column: AnyPgColumn): SQL => sql`${column} ~ '^[0-9a-f]{64}$'`;
