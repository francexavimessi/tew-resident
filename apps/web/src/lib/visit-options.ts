import { BANGKOK_TIME_ZONE, formatThaiDate } from '@tew-resident/shared/dates';
import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import { addDays, bangkokDayOf, weekdayOf } from '@tew-resident/shared/visit-slots';

import type { PublicRoomCard, PublicRooms } from '@/lib/api/public-types';

/** A room that can be visited: only what the list of rooms shows. */
export interface VisitRoom extends Pick<PublicRoomCard, 'number' | 'typeName' | 'rentSatang'> {
  /** "ชั้น 3" */
  floor: string;
}

/** What can be chosen for a viewing. */
export interface VisitOptions {
  /** In Bangkok, `YYYY-MM-DD`. */
  today: string;
  rooms: readonly VisitRoom[];
  /** In order of time. Those with `remaining: 0` are full. */
  slots: readonly VisitSlot[];
}

/** Of GET /api/public/rooms?available=1 */
export const toVisitRooms = ({ floors }: PublicRooms): VisitRoom[] =>
  floors.flatMap(({ label, rooms }) =>
    rooms.map(({ number, typeName, rentSatang }) => ({
      number,
      typeName,
      rentSatang,
      floor: label,
    })),
  );

export const isFree = ({ remaining }: VisitSlot): boolean => remaining > 0;

export interface SlotDay {
  day: string;
  slots: VisitSlot[];
  isFull: boolean;
}

/** The slots by day in Bangkok. Days without viewings are left out. */
export function slotDays(slots: readonly VisitSlot[]): SlotDay[] {
  const days = new Map<string, VisitSlot[]>();
  for (const slot of slots) {
    const day = slotDay(slot.startsAt);
    days.set(day, [...(days.get(day) ?? []), slot]);
  }
  return [...days].map(([day, ofDay]) => ({ day, slots: ofDay, isFull: !ofDay.some(isFree) }));
}

export const slotDay = (startsAt: string): string => bangkokDayOf(new Date(startsAt));

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: BANGKOK_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
/** "15:30" */
export const slotTime = (startsAt: string): string => clock.format(new Date(startsAt));

// Our own names: those of Intl can differ between the server and a phone.
export const WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const weekday = (day: string) => WEEKDAYS[weekdayOf(day)] ?? '';

/** "24 ธ.ค.": the days on offer are near, so the year says nothing. */
export const shortDate = (day: string): string => dateOf(day).replace(/ \d+$/, '');

/** "วันนี้", "พรุ่งนี้" or the weekday. */
export function dayName(day: string, today: string): string {
  if (day === today) return 'วันนี้';
  return day === addDays(today, 1) ? 'พรุ่งนี้' : weekday(day);
}

/** "25 ธ.ค. 2569", of a day. */
export const dateOf = (day: string): string => formatThaiDate(`${day}T12:00:00+07:00`);

/** "วันศุกร์ 25 ธ.ค. 2569" */
export const fullDay = (day: string): string => `วัน${weekday(day)} ${dateOf(day)}`;

/** "วันศุกร์ 25 ธ.ค." */
export const longDay = (day: string): string => `วัน${weekday(day)} ${shortDate(day)}`;

/** "10:00–10:30 น." */
export const slotSpan = ({ startsAt, endsAt }: Pick<VisitSlot, 'startsAt' | 'endsAt'>): string =>
  `${slotTime(startsAt)}–${slotTime(endsAt)} น.`;

/** "วันศุกร์ 25 ธ.ค. 10:00 น." */
export const slotWhen = (startsAt: string): string =>
  `${longDay(slotDay(startsAt))} ${slotTime(startsAt)} น.`;
