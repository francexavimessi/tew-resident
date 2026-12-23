import { addDays } from '@tew-resident/shared/visit-slots';
import { eq, sql } from 'drizzle-orm';

import { FAKE_CAPTCHA_TOKEN } from '../src/captcha/fake';
import type { Queryable } from '../src/db/client';
import { settings, visitHours, visitRooms, visits, visitSlots } from '../src/db/schema';
import type { NewVisit } from '../src/modules/visits/service';
import { NAME } from './booking-client';
import { day } from './domain';
import { createRoom, createVisit, type Visit } from './factories';
import { BOOKER_EMAIL } from './verification-client';

/** Helpers of the tests of viewings (T23). Slots are tomorrow or later, so any time of day will do. */

type Rules = Partial<
  Pick<
    typeof settings.$inferInsert,
    'visitsEnabled' | 'visitSlotMinutes' | 'visitCapacityPerSlot' | 'visitHorizonDays'
  >
>;

/** Viewings every day from 10:00 to 17:00, 30 minutes each, two at a time, 14 days ahead. */
export async function openSchedule(db: Queryable, rules: Rules = {}): Promise<void> {
  await db.update(settings).set({ visitsEnabled: true, ...rules });
  await db.delete(visitHours);
  await db.insert(visitHours).values(
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startTime: '10:00',
      endTime: '17:00',
    })),
  );
}

/** This time in Bangkok, `days` from today. */
export const slotOn = async (db: Queryable, time = '10:00', days = 1): Promise<Date> =>
  new Date(`${addDays(await day(db), days)}T${time}:00+07:00`);

export const newVisit = (
  email: string,
  slotStartsAt: Date,
  roomIds: string[],
  overrides: Partial<NewVisit> = {},
): NewVisit => ({
  slotStartsAt,
  roomIds,
  contact: { name: 'ผู้นัด', email, phone: '0812345678' },
  note: null,
  consentAt: new Date(),
  emailVerifiedAt: new Date(),
  ...overrides,
});

/** The body of POST /api/booker/visits. `undefined` leaves a field out. */
export const directVisit = (slot: Date, roomNumbers: string[], overrides: object = {}) => ({
  slotStartsAt: slot.toISOString(),
  roomNumbers,
  contactName: NAME,
  contactPhone: '081-234 5678',
  consent: true,
  ...overrides,
});

/** The body of POST /api/public/visit-requests. */
export const visitForm = (slot: Date, roomNumbers: string[], overrides: object = {}) =>
  directVisit(slot, roomNumbers, {
    contactEmail: BOOKER_EMAIL,
    turnstileToken: FAKE_CAPTCHA_TOKEN,
    ...overrides,
  });

/** A visit in the slot that starts then, whatever the schedule says. */
export async function visitIn(
  db: Queryable,
  startsAt: Date,
  { minutes = 30, ...overrides }: Parameters<typeof createVisit>[1] & { minutes?: number } = {},
): Promise<Visit> {
  const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
  const [slot] = await db
    .insert(visitSlots)
    .values({ startsAt, endsAt })
    .onConflictDoUpdate({ target: visitSlots.startsAt, set: { endsAt } })
    .returning({ id: visitSlots.id });
  return createVisit(db, { ...overrides, slotId: slot?.id });
}

/** Moves the slot of a visit, in minutes from now by the database; negative is ago. */
export const moveSlot = (db: Queryable, visit: { slotId: string }, start: number, end: number) =>
  db
    .update(visitSlots)
    .set({
      startsAt: sql`now() + make_interval(mins => ${start})`,
      endsAt: sql`now() + make_interval(mins => ${end})`,
    })
    .where(eq(visitSlots.id, visit.slotId));

export async function visitRow(db: Queryable, id: string) {
  const [row] = await db
    .select({ visit: visits, startsAt: visitSlots.startsAt, endsAt: visitSlots.endsAt })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(eq(visits.id, id));
  if (!row) throw new Error('no visit');
  return { ...row.visit, startsAt: row.startsAt, endsAt: row.endsAt };
}

export async function withRoom(db: Queryable, visit: { id: string }) {
  const room = await createRoom(db);
  await db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
  return room;
}
