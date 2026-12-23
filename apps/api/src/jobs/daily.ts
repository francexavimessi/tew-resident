import { addDays, bangkokDayOf } from '@tew-resident/shared/visit-slots';

const MINUTE = 60_000;

/** How long a daily job that failed waits before it is tried again. */
export const DAILY_RETRY_MS = 15 * MINUTE;

/** A recorded time further ahead than this is from a clock that was wrong: as if never recorded. */
const CLOCK_TOLERANCE_MS = 5 * MINUTE;

/** The last moment, not after `now`, when it was `at` (`HH:MM`) in Asia/Bangkok (UTC+7 all year). */
export function latestSlot(now: Date, at: string): Date {
  const today = bangkokDayOf(now);
  const slotOn = (day: string) => new Date(`${day}T${at}:00+07:00`);
  const slot = slotOn(today);
  return slot > now ? slotOn(addDays(today, -1)) : slot;
}

/**
 * The time of day that a daily job still has to be run for, or null. It is due when it has not
 * worked since the last such time. So a job that was missed, for one day or for many, runs once as
 * soon as a worker is there, and a job that failed is tried again every DAILY_RETRY_MS.
 *
 * All three times come from the clock of the database.
 */
export function dueSlot(
  { now, lastRunAt, lastOkAt }: { now: Date; lastRunAt: Date | null; lastOkAt: Date | null },
  at: string,
): Date | null {
  const known = (time: Date | null) =>
    time !== null && time.getTime() <= now.getTime() + CLOCK_TOLERANCE_MS ? time : null;
  const slot = latestSlot(now, at);
  const ok = known(lastOkAt);
  if (ok && ok >= slot) return null;
  const run = known(lastRunAt);
  const isRetry = run !== null && run >= slot;
  return isRetry && now.getTime() - run.getTime() < DAILY_RETRY_MS ? null : slot;
}
