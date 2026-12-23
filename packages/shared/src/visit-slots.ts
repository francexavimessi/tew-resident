/**
 * The slots people can choose for a viewing (AC-54), made from the weekly schedule. The API offers
 * exactly these, so a preview of a schedule that is not saved yet can use the same function.
 *
 * Days and times are those of Asia/Bangkok, which is UTC+7 all year.
 */

export interface VisitHours {
  /** 0 is Sunday. */
  weekday: number;
  /** `HH:MM` */
  startTime: string;
  endTime: string;
}

export interface VisitSchedule {
  /** While false there are no slots at all. */
  visitsEnabled: boolean;
  slotMinutes: number;
  /** Visits at the same time. */
  capacityPerSlot: number;
  /** The last day that is offered is this many days after today. */
  horizonDays: number;
  /** Several ranges a day are fine; they do not overlap. */
  hours: VisitHours[];
  /** Days without viewings, `YYYY-MM-DD`. */
  closures: { date: string; note: string | null }[];
}

export interface VisitSlotTimes {
  startsAt: Date;
  endsAt: Date;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const BANGKOK_OFFSET = 7 * 60 * MINUTE;

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The day in Bangkok at this moment, `YYYY-MM-DD`. */
export const bangkokDayOf = (time: Date): string => dayOf(time.getTime() + BANGKOK_OFFSET);

export const addDays = (day: string, days: number): string =>
  dayOf(Date.parse(`${day}T00:00:00Z`) + days * DAY);

/** The moment it is `time` (`HH:MM`) in Bangkok on `day`. */
const bangkokInstant = (day: string, time: string): number =>
  Date.parse(`${day}T${time}:00Z`) - BANGKOK_OFFSET;

export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * Every slot from `from` to `to`, both included, that starts after `now` and within the horizon, in
 * order. Each range is filled with whole slots from its start; what is left at its end is not used.
 * `now` should come from the clock of the database.
 */
export function visitSlots(
  schedule: VisitSchedule,
  now: Date,
  { from, to }: { from?: string; to?: string } = {},
): VisitSlotTimes[] {
  if (!schedule.visitsEnabled) return [];
  const today = bangkokDayOf(now);
  const horizon = addDays(today, schedule.horizonDays);
  const first = from !== undefined && from > today ? from : today;
  const last = to !== undefined && to < horizon ? to : horizon;
  const closed = new Set(schedule.closures.map(({ date }) => date));
  const length = schedule.slotMinutes * MINUTE;

  const slots: VisitSlotTimes[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) {
    if (closed.has(day)) continue;
    const weekday = weekdayOf(day);
    const ranges = schedule.hours
      .filter((range) => range.weekday === weekday)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const { startTime, endTime } of ranges) {
      const end = bangkokInstant(day, endTime);
      for (let start = bangkokInstant(day, startTime); start + length <= end; start += length) {
        if (start <= now.getTime()) continue;
        slots.push({ startsAt: new Date(start), endsAt: new Date(start + length) });
      }
    }
  }
  return slots;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** The first range with no room for even one slot, so nothing in it would ever be offered. */
export const rangeShorterThanSlot = ({
  hours,
  slotMinutes,
}: Pick<VisitSchedule, 'hours' | 'slotMinutes'>): VisitHours | undefined =>
  hours.find(({ startTime, endTime }) => minutesOf(endTime) - minutesOf(startTime) < slotMinutes);

/** The slot that starts at exactly this moment, if it is one of `visitSlots`. */
export function visitSlotAt(
  schedule: VisitSchedule,
  now: Date,
  startsAt: Date,
): VisitSlotTimes | undefined {
  const day = bangkokDayOf(startsAt);
  return visitSlots(schedule, now, { from: day, to: day }).find(
    (slot) => slot.startsAt.getTime() === startsAt.getTime(),
  );
}
