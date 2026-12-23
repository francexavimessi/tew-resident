import { expireStaleHolds } from '../modules/bookings/expire';
import type { LockedJob } from './job';

/** Ends every hold that is over (AC-14, R4), which also frees the room and tells the booker. */
export const holdSweep: LockedJob = {
  name: 'hold-sweep',
  command: 'hold-sweep',
  schedule: { kind: 'every', ms: 60_000, jitterMs: 5_000 },
  async run({ tx }) {
    const expired = await expireStaleHolds(tx);
    return { details: { expired: expired.length } };
  },
};
