import { sql } from 'drizzle-orm';
import { integer, timestamp, uuid } from 'drizzle-orm/pg-core';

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
