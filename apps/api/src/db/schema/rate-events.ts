import { check, index, pgTable, text } from 'drizzle-orm/pg-core';

import { isSha256Hex, primaryId, timestamps } from './columns';
import { rateKind } from './enums';

/**
 * One row per counted attempt; a rate limit counts the rows of a kind and key in a time window.
 * Rows older than 30 days are deleted (T24).
 */
export const rateEvents = pgTable(
  'rate_events',
  {
    id: primaryId(),
    kind: rateKind('kind').notNull(),
    /** HMAC-SHA256 of the email or IP address, never the value itself. */
    keyHmac: text('key_hmac').notNull(),
    ...timestamps(),
  },
  (t) => [
    index('rate_events_kind_key_created_at_idx').on(t.kind, t.keyHmac, t.createdAt),
    check('rate_events_key_hmac_ck', isSha256Hex(t.keyHmac)),
  ],
);
