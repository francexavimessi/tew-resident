import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { primaryId, timestamps } from './columns';
import { userRole } from './enums';

/**
 * Accounts exist only for RESIDENT (created at check-in) and ADMIN (CLI or /admin/users). Bookers
 * have no account. The app stores emails normalized (trim + lowercase); the unique index compares
 * with lower() as well, so `A@x.com` and `a@x.com` are the same account (AC-11).
 */
export const users = pgTable(
  'users',
  {
    id: primaryId(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    /** Normalized `0XXXXXXXXX`. */
    phone: text('phone'),
    /** NULL until the person sets a password from the emailed link, so they cannot log in yet. */
    passwordHash: text('password_hash'),
    role: userRole('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
    check('users_phone_ck', sql`${t.phone} ~ '^0[0-9]{9}$'`),
  ],
);
