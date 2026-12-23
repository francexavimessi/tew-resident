import { MOVE_IN_WITHIN_YEARS } from '@tew-resident/shared/booking-rules';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';

/** The first and the last day, `YYYY-MM-DD`, that a booking can start. */
export interface MoveInRange {
  first: string;
  last: string;
}

/**
 * The days the API accepts (assertMoveInDate): from today in Bangkok to a year ahead. Call it on
 * the server, so that neither the clock nor the time zone of the phone matters.
 */
export function moveInRange(now: Date = new Date()): MoveInRange {
  const first = bangkokDayOf(now);
  const day = `${Number(first.slice(0, 4)) + MOVE_IN_WITHIN_YEARS}${first.slice(4)}`;
  // Postgres counts a year from 29 February to the 28th.
  return { first, last: day.endsWith('-02-29') ? day.replace(/29$/, '28') : day };
}

/** Why somebody cannot move in on `day`, in the words of the API; null when they can. */
export function moveInProblem(day: string, { first, last }: MoveInRange): string | null {
  if (day < first) return 'วันที่จะเข้าพักต้องเป็นวันนี้หรือหลังจากนี้';
  if (day > last) return `วันที่จะเข้าพักต้องไม่เกิน ${MOVE_IN_WITHIN_YEARS} ปีจากวันนี้ (ใช้ปี ค.ศ.)`;
  return null;
}
