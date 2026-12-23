import { LOOKUPS_PER_HOUR } from '@tew-resident/shared/booking-rules';
import { eq } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { settings } from '../../db/schema';
import { orNotFound } from '../../http/errors';
import type { RateKeys, RateLimit } from '../../security/rate-limit';

/** Who makes a request, and for what. */
export interface Requester {
  purpose: 'BOOKING' | 'VISIT' | 'LOOKUP';
  /** Normalized (shared/email.ts). */
  email: string;
  ip: string;
}

const HOUR = 60;
const DAY = 24 * HOUR;

/**
 * How many requests one email and one address can make (AC-51). A booking or visit made straight
 * from a booker session counts here as well, so a session is no way around the limit.
 */
export async function requestLimits(
  tx: Transaction,
  keys: RateKeys,
  { purpose, email, ip }: Requester,
): Promise<RateLimit[]> {
  let limit: Pick<RateLimit, 'kind' | 'max' | 'windowMinutes'>;
  if (purpose === 'LOOKUP') {
    limit = { kind: 'LOOKUP_REQUEST', max: LOOKUPS_PER_HOUR, windowMinutes: HOUR };
  } else {
    const [saved] = await tx
      .select({ max: settings.bookingRequestsPerDay })
      .from(settings)
      .where(eq(settings.id, 1));
    limit = {
      kind: purpose === 'BOOKING' ? 'BOOKING_REQUEST' : 'VISIT_REQUEST',
      max: orNotFound(saved).max,
      windowMinutes: DAY,
    };
  }
  return [
    { ...limit, key: keys.email(email) },
    { ...limit, key: keys.ip(ip) },
  ];
}
