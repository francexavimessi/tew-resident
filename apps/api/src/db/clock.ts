import { type SQL, sql } from 'drizzle-orm';

import type { Queryable } from './client';

/**
 * The time by the database, for a decision made after waiting for a lock: `now()` stands still
 * from the start of the transaction, so a hold that ended during the wait would still look open.
 * Never earlier than `now()`, which room_status_view uses, even if the clock is set back.
 */
export const currentTime: SQL<Date> = sql`greatest(now(), clock_timestamp())`;

/** The day in Asia/Bangkok at `time`, as `YYYY-MM-DD`, whatever the time zone of the connection. */
export const bangkokDay = (time: SQL = currentTime) =>
  sql<string>`to_char((${time}) AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD')`;

/** Today in Asia/Bangkok, `YYYY-MM-DD`, so days compare as text. */
export async function bangkokToday(db: Queryable): Promise<string> {
  const { rows } = await db.execute<{ today: string }>(sql`SELECT ${bangkokDay()} AS today`);
  const today = rows[0]?.today;
  if (today === undefined) throw new Error('the database gave no date');
  return today;
}
