import type { VISIT_STATUSES } from '@tew-resident/shared/schemas/booker';
import { daySchema } from '@tew-resident/shared/schemas/booking';
import { addDays, weekdayOf } from '@tew-resident/shared/visit-slots';

import { dateOf, fullDay, shortDate } from './visit-options';

/**
 * What the address of the agenda says: `/admin/visits?date=&view=&status=`. Anybody can type it.
 * Days are those of Bangkok, `YYYY-MM-DD`.
 */

export const AGENDA_VIEWS = ['day', 'week'] as const;

export interface AgendaPlace {
  /** The day itself, or any day of the week. */
  day: string;
  view: (typeof AGENDA_VIEWS)[number];
  /** Undefined: all of them. */
  status?: (typeof VISIT_STATUSES)[number] | undefined;
}

/** The day of `?date=`; anything but a real day of this century is today. */
export function dayParam(value: string | string[] | undefined, today: string): string {
  const day = daySchema.safeParse(value);
  return day.success && day.data.startsWith('20') ? day.data : today;
}

/** One day, or the week from Monday to Sunday that it is in. */
export function agendaDays({ day, view }: AgendaPlace): [string, ...string[]] {
  if (view === 'day') return [day];
  const monday = addDays(day, -((weekdayOf(day) + 6) % 7));
  return [monday, ...[1, 2, 3, 4, 5, 6].map((days) => addDays(monday, days))];
}

/** "วันศุกร์ 25 ธ.ค. 2569" or "21 ธ.ค. – 27 ธ.ค. 2569" */
export function periodLabel(place: AgendaPlace): string {
  const days = agendaDays(place);
  const [first] = days;
  const last = days.at(-1) ?? first;
  if (first === last) return fullDay(first);
  const isOneYear = first.slice(0, 4) === last.slice(0, 4);
  return `${isOneYear ? shortDate(first) : dateOf(first)} – ${dateOf(last)}`;
}

/** Without what is the usual: today, one day, every status. */
export function agendaHref({ day, view, status }: AgendaPlace, today: string): string {
  const query = new URLSearchParams();
  if (day !== today) query.set('date', day);
  if (view !== 'day') query.set('view', view);
  if (status) query.set('status', status);
  const text = query.toString();
  return `/admin/visits${text && `?${text}`}`;
}
