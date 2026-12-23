import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { isSha256Hex, primaryId, timestamps, timestamptz } from './columns';
import { passwordTokenPurpose } from './enums';
import { users } from './users';

/** Emailed links to set the first password or reset it. Each works once, until it expires. */
export const passwordTokens = pgTable(
  'password_tokens',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: passwordTokenPurpose('purpose').notNull(),
    /** SHA-256 of the random token in the link. */
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('password_tokens_token_hash_uq').on(t.tokenHash),
    index('password_tokens_user_id_idx').on(t.userId),
    check('password_tokens_token_hash_ck', isSha256Hex(t.tokenHash)),
  ],
);
