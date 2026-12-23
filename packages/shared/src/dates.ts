/**
 * Dates for people are shown in the Buddhist Era (พ.ศ.) and Bangkok time, whatever time zone
 * the server or browser runs in (plan A5). Store and send dates as UTC instants.
 */

export const BANGKOK_TIME_ZONE = 'Asia/Bangkok';

// Buddhist calendar with Latin digits: "5 ม.ค. 2570".
const LOCALE = 'th-TH-u-ca-buddhist-nu-latn';

export type DateInput = Date | string | number;

const dateFormats = {
  short: new Intl.DateTimeFormat(LOCALE, {
    timeZone: BANGKOK_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }),
  long: new Intl.DateTimeFormat(LOCALE, {
    timeZone: BANGKOK_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }),
};

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  timeZone: BANGKOK_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`invalid date: ${String(value)}`);
  return date;
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

/** "5 ม.ค. 2570", or "5 มกราคม 2570" with `{ month: 'long' }`. */
export function formatThaiDate(
  value: DateInput,
  { month = 'short' }: { month?: 'short' | 'long' } = {},
): string {
  // Built from parts so the separators stay the same across ICU versions.
  const parts = dateFormats[month].formatToParts(toDate(value));
  return `${part(parts, 'day')} ${part(parts, 'month')} ${part(parts, 'year')}`;
}

/** "5 ม.ค. 2570 14:05 น." */
export function formatThaiDateTime(value: DateInput): string {
  const date = toDate(value);
  const parts = timeFormat.formatToParts(date);
  return `${formatThaiDate(date)} ${part(parts, 'hour')}:${part(parts, 'minute')} น.`;
}

/** "20 ธ.ค. 10:00", for short titles about something in the near future. */
export function formatThaiDayTime(value: DateInput): string {
  const date = toDate(value);
  const day = dateFormats.short.formatToParts(date);
  const time = timeFormat.formatToParts(date);
  return `${part(day, 'day')} ${part(day, 'month')} ${part(time, 'hour')}:${part(time, 'minute')}`;
}
