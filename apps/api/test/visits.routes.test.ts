import type { AdminBookingDetail } from '@tew-resident/shared/schemas/admin-bookings';
import type { BookerVisit } from '@tew-resident/shared/schemas/booker';
import type {
  Confirmation,
  VerificationRequested,
} from '@tew-resident/shared/schemas/verification';
import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import type {
  AdminVisitDetail,
  AdminVisitItem,
  AdminVisitSchedule,
} from '@tew-resident/shared/schemas/visits';
import { eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  bookings,
  emailVerifications,
  manageTokens,
  outboxEvents,
  rateEvents,
  settings,
  visits,
} from '../src/db/schema';
import { blockContact } from '../src/modules/contacts/blocklist.service';
import { createToken } from '../src/security/tokens';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { bookerToken, NAME, PHONE } from './booking-client';
import { useTestDb } from './db';
import { day } from './domain';
import {
  createBooking,
  createRoom,
  createTenancy,
  createUser,
  createVisit,
  type Room,
} from './factories';
import { assertInvariants } from './invariants';
import { codeIn, createTestNotifications } from './mail-capture';
import { queriesOf } from './query-log';
import { BOOKER_EMAIL, newIp } from './verification-client';
import {
  directVisit,
  moveSlot,
  openSchedule,
  slotOn,
  visitForm,
  visitIn,
  withRoom,
} from './visit-client';

const t = useTestDb();
const client = useAdminApi(t);
const REQUESTS = '/api/public/visit-requests';
const SCHEDULE = '/api/admin/settings/visit-schedule';

let room: Room;
let slot: Date;
beforeEach(async () => {
  await openSchedule(t.db);
  room = await createRoom(t.db);
  slot = await slotOn(t.db);
});

type Who = { booker?: string; session?: string; ip?: string };
const post = (url: string, body?: object, who: Who = {}) =>
  client.api.request({ method: 'POST', url, body, ip: newIp(), ...who });
const get = (url: string, who: Who = {}) => client.api.request({ method: 'GET', url, ...who });
const send = (overrides: object = {}, who: Who = {}) =>
  post(REQUESTS, visitForm(slot, [room.number], overrides), who);
const dataOf = <T>(res: LightMyRequestResponse, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<{ data: T }>().data;
};
const slotsOf = async (query = '', who: Who = {}) =>
  dataOf<{ slots: VisitSlot[] }>(await get(`/api/public/visit-slots${query}`, who)).slots;
const byEmail = (email = BOOKER_EMAIL) => bookerToken(t.db, { scope: 'EMAIL', email });

describe('GET /api/public/visit-slots', () => {
  it('gives the times and how many places are left, and nothing about people', async () => {
    await visitIn(t.db, slot, { contactEmail: BOOKER_EMAIL, contactName: NAME, note: 'SENTINEL' });
    const tomorrow = await day(t.db, 1);
    const res = await get(`/api/public/visit-slots?from=${tomorrow}&to=${tomorrow}`);
    expect(res.headers['cache-control']).toBe('no-store');
    const { slots } = dataOf<{ slots: VisitSlot[] }>(res);
    expect(slots).toHaveLength(14);
    expect(slots[0]).toEqual({
      startsAt: slot.toISOString(),
      endsAt: new Date(slot.getTime() + 30 * 60_000).toISOString(),
      remaining: 1,
    });
    expect(res.body).not.toMatch(/sentinel|visitor|@/i);
  });

  it('without days, the whole horizon; a day that is not one is 400', async () => {
    const all = await slotsOf();
    expect(all.at(-1)?.startsAt).toBe((await slotOn(t.db, '16:30', 14)).toISOString());
    expect(errorOf(await get('/api/public/visit-slots?from=2570-13-01'))).toEqual(invalid('from'));
  });

  it('is empty while viewings are off', async () => {
    await t.db.update(settings).set({ visitsEnabled: false });
    expect(await slotsOf()).toEqual([]);
  });
});

describe('POST /api/public/visit-requests', () => {
  async function confirm({ verificationId }: VerificationRequested) {
    const n = createTestNotifications(t.db);
    await n.runOnce();
    const code = codeIn(n.mail.to(BOOKER_EMAIL).at(-1));
    return post(`/api/public/verifications/${verificationId}/confirm`, { code });
  }

  it('waits for the email, and then the visitor sees the visit and can cancel it', async () => {
    const res = await send({ roomNumbers: [room.number.toLowerCase()], note: 'มา 2 คน' });
    expect(res.cookies).toEqual([]);
    expect(res.headers['cache-control']).toBe('no-store');
    const requested = dataOf<VerificationRequested>(res, 202);
    expect(requested).toEqual({
      verificationId: expect.any(String),
      maskedEmail: 'pi***@example.test',
      resendAvailableAt: expect.any(String),
    });
    expect(await t.db.$count(visits)).toBe(0);

    const confirmed = await confirm(requested);
    const { outcome, visitId } = dataOf<Confirmation>(confirmed);
    expect(outcome).toBe('VISIT_CREATED');
    const booker = confirmed.cookies[0]?.value;
    const cancelled = dataOf<BookerVisit>(
      await post(`/api/booker/visits/${visitId}/cancel`, undefined, { booker }),
    );
    expect(cancelled).toMatchObject({
      id: visitId,
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
      roomNumbers: [room.number],
      contact: { phone: '08x-xxx-5678' },
    });
    await assertInvariants(t.db);
  });

  it('AC-50: without a captcha there is nothing, not even an answer about the room', async () => {
    for (const turnstileToken of [undefined, '', 'bot']) {
      const res = await send({ turnstileToken, roomNumbers: ['X-0'] });
      expect(errorOf(res)).toMatchObject({ status: 400, code: 'CAPTCHA_FAILED' });
    }
    client.captcha.goDown();
    expect(errorOf(await send())).toMatchObject({ status: 503, code: 'CAPTCHA_UNAVAILABLE' });
    expect(client.captcha.calls.every(({ action }) => action === 'visit')).toBe(true);
    expect(await t.db.$count(emailVerifications)).toBe(0);
    expect(await t.db.$count(rateEvents)).toBe(0);
  });

  it.each([
    [{ roomNumbers: [] }, 'roomNumbers'],
    [{ roomNumbers: ['1', '2', '3', '4', '5', '6'] }, 'roomNumbers'],
    [{ slotStartsAt: 'tomorrow' }, 'slotStartsAt'],
    [{ consent: undefined }, 'consent'],
    [{ contactPhone: '12' }, 'contactPhone'],
    [{ contactEmail: 'a@b' }, 'contactEmail'],
    [{ contactName: undefined }, 'contactName'],
  ])('%j is 400 with that field, before the captcha', async (overrides, field) => {
    expect(errorOf(await send(overrides))).toEqual(invalid(field));
    expect(client.captcha.calls).toEqual([]);
  });

  it('G26: every room has to be free now, and the message names those that are not', async () => {
    const reserved = await createRoom(t.db);
    await createBooking(t.db, { roomId: reserved.id });
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    const res = await send({ roomNumbers: [room.number, reserved.number, archived.number] });
    expect(errorOf(res)).toEqual({
      status: 409,
      code: 'ROOM_NOT_AVAILABLE',
      fields: ['roomNumbers'],
    });
    const { message } = res.json<{ error: { message: string } }>().error;
    expect(message).toContain(reserved.number);
    expect(message).toContain(archived.number);
    expect(message).not.toContain(room.number);
  });

  it('a slot that is past, not in the schedule or full is refused at once and not counted', async () => {
    const full = await slotOn(t.db, '11:00');
    await visitIn(t.db, full);
    await visitIn(t.db, full);
    const times = [
      full,
      await slotOn(t.db, '10:05'),
      await slotOn(t.db, '10:00', -1),
      await slotOn(t.db, '10:00', 15),
    ];
    for (const time of times) {
      const res = await send({ slotStartsAt: time.toISOString() });
      expect(errorOf(res)).toEqual({ status: 409, code: 'SLOT_FULL', fields: ['slotStartsAt'] });
    }
    expect(await t.db.$count(rateEvents)).toBe(0);
    expect(await t.db.$count(outboxEvents)).toBe(0);
  });

  it('AC-51: the fourth request in a day is 429; bookings are counted apart', async () => {
    for (let i = 0; i < 3; i += 1) dataOf(await send(), 202);
    expect(errorOf(await send())).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    dataOf(await send({ contactEmail: 'other@example.test' }), 202);
  });

  it('R16: blocked, with a visit or unknown: the same answer after the same queries', async () => {
    await blockContact(t.db, client.admin.id, {
      kind: 'EMAIL',
      value: 'blocked@example.test',
      reason: 'ก',
    });
    await createVisit(t.db, { contactEmail: 'active@example.test' });
    const seen = [];
    for (const name of ['blocked', 'active', 'nobody']) {
      const { result, queries } = await queriesOf(() =>
        send({ contactEmail: `${name}@example.test` }),
      );
      const data = dataOf<VerificationRequested>(result, 202);
      seen.push({ keys: Object.keys(data), headers: Object.keys(result.headers), queries });
    }
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
  });

  it('AC-8: an account cookie changes nothing', async () => {
    const resident = await createUser(t.db);
    await createTenancy(t.db, { userId: resident.id });
    for (const session of [client.session, await signIn(t.db, resident)]) {
      const mask = dataOf<VerificationRequested>(await send({}, { session }), 202).maskedEmail;
      expect(mask).toBe('pi***@example.test');
      expect(await slotsOf('', { session })).toEqual(await slotsOf());
    }
    const stored = await t.db.select().from(emailVerifications);
    expect(stored.map(({ email }) => email)).toEqual([BOOKER_EMAIL, BOOKER_EMAIL]);
  });
});

describe('POST /api/booker/visits', () => {
  const direct = async (overrides: object = {}, booker?: string) =>
    post('/api/booker/visits', directVisit(slot, [room.number], overrides), {
      booker: booker ?? (await byEmail()),
    });

  it('makes a visit with the email of the session, without a new code', async () => {
    const { outcome, visitId } = dataOf<Confirmation>(await direct(), 201);
    expect(outcome).toBe('VISIT_CREATED');
    const [visit] = await t.db.select().from(visits);
    expect(visit).toMatchObject({ id: visitId, contactEmail: BOOKER_EMAIL, contactPhone: PHONE });
  });

  it('answers 200 with the reason, and other slots or rooms, when it does not work out', async () => {
    const booker = await byEmail();
    const outcomeOf = async (overrides: object = {}) =>
      dataOf<Confirmation>(await direct(overrides, booker));
    await visitIn(t.db, slot);
    await visitIn(t.db, slot);
    const full = await outcomeOf();
    expect(full.outcome).toBe('SLOT_FULL');
    expect(full.nextSlots).toHaveLength(3);
    expect(full.message).toMatch(/เต็ม/);
    const unknown = await outcomeOf({ roomNumbers: ['X-0'] });
    expect(unknown.outcome).toBe('ROOM_NOT_AVAILABLE');
    expect(unknown.alternatives?.map(({ number }) => number)).toEqual([room.number]);

    const later = { slotStartsAt: (await slotOn(t.db, '12:00')).toISOString() };
    dataOf(await direct(later, booker), 201);
    expect((await outcomeOf(later)).outcome).toBe('ACTIVE_VISIT_EXISTS');
    await t.db.delete(rateEvents);
    await blockContact(t.db, client.admin.id, { kind: 'PHONE', value: PHONE, reason: 'ลับ' });
    expect(await outcomeOf(later)).toEqual({
      outcome: 'CONTACT_BLOCKED',
      message: 'กรุณาติดต่อหอพัก',
    });
  });

  it('counts as a request, the refused ones after the slot was free too', async () => {
    const booker = await byEmail();
    await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    for (let i = 0; i < 3; i += 1) dataOf(await direct({}, booker));
    expect(errorOf(await direct({}, booker))).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });

  it('needs an EMAIL session, and takes no email or captcha of its own', async () => {
    const visit = await createVisit(t.db, { contactEmail: BOOKER_EMAIL, status: 'CANCELLED' });
    const item = await bookerToken(t.db, {
      scope: 'ITEM',
      email: BOOKER_EMAIL,
      visitId: visit.id,
    });
    expect(errorOf(await direct({}, item))).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(errorOf(await direct({ contactEmail: 'other@example.test' }))).toEqual(invalid('root'));
    expect(await t.db.$count(visits)).toBe(1);
  });
});

describe('POST /api/booker/visits/:id/cancel', () => {
  it('a link cancels its own visit only; to everyone else the visit is not there', async () => {
    const visit = await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    const { token, hash } = createToken();
    await t.db.insert(manageTokens).values({ visitId: visit.id, tokenHash: hash });
    const opened = await post('/api/public/manage-links/exchange', { token });
    const ofLink = opened.cookies[0]?.value;
    const booking = await createBooking(t.db, { contactEmail: BOOKER_EMAIL });
    const ofBooking = await bookerToken(t.db, {
      scope: 'ITEM',
      email: BOOKER_EMAIL,
      bookingId: booking.id,
    });
    const cancel = (booker: string | undefined, id = visit.id) =>
      post(`/api/booker/visits/${id}/cancel`, undefined, { booker });
    for (const booker of [ofBooking, await byEmail('other@example.test')]) {
      expect(errorOf(await cancel(booker)).status).toBe(404);
    }
    expect(errorOf(await cancel(ofLink, booking.id)).status).toBe(404);
    expect(errorOf(await cancel(ofLink, 'x')).status).toBe(404);
    expect(dataOf<BookerVisit>(await cancel(ofLink)).status).toBe('CANCELLED');
    expect(errorOf(await cancel(ofLink))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
    expect(errorOf(await post('/api/public/manage-links/exchange', { token })).status).toBe(410);
  });
});

describe('/api/admin/visits', () => {
  const list = async (query: string) =>
    client.ok<{ visits: AdminVisitItem[] }>('GET', `/api/admin/visits${query}`);
  const act = (id: string, action: string, body?: object) =>
    client.send('POST', `/api/admin/visits/${id}/${action}`, body);

  it('lists the visits of some days by time, with a filter', async () => {
    const [tomorrow, next] = [await day(t.db, 1), await day(t.db, 2)];
    const late = await visitIn(t.db, await slotOn(t.db, '16:30', 2), { status: 'CONFIRMED' });
    const early = await visitIn(t.db, slot);
    const second = await visitIn(t.db, await slotOn(t.db, '10:00', 2));
    await visitIn(t.db, await slotOn(t.db, '10:00', 3));
    const ids = async (query: string) => (await list(query)).visits.map(({ id }) => id);
    expect(await ids(`?from=${tomorrow}&to=${next}`)).toEqual([early.id, second.id, late.id]);
    expect(await ids(`?from=${next}&to=${next}&status=CONFIRMED`)).toEqual([late.id]);
    // Without days: a week from today.
    expect(await ids('')).toHaveLength(4);
    const bad = await client.send('GET', `/api/admin/visits?from=${next}&to=${tomorrow}`);
    expect(errorOf(bad)).toEqual(invalid('to'));
  });

  it('a day is one in Bangkok', async () => {
    const midnight = await visitIn(t.db, await slotOn(t.db, '00:00', 2));
    const [tomorrow, next] = [await day(t.db, 1), await day(t.db, 2)];
    expect((await list(`?from=${tomorrow}&to=${tomorrow}`)).visits).toEqual([]);
    expect((await list(`?from=${next}&to=${next}`)).visits).toMatchObject([{ id: midnight.id }]);
  });

  it('shows one with its rooms as they are now, its contact and their history (AC-53)', async () => {
    const visit = await visitIn(t.db, slot, {
      contactEmail: BOOKER_EMAIL,
      contactName: NAME,
      contactPhone: PHONE,
      note: 'มา 2 คน',
    });
    const taken = await withRoom(t.db, visit);
    await createBooking(t.db, { roomId: taken.id });
    await createVisit(t.db, { contactPhone: PHONE, status: 'NO_SHOW' });
    const detail = await client.ok<AdminVisitDetail>('GET', `/api/admin/visits/${visit.id}`);
    expect(detail).toMatchObject({
      id: visit.id,
      status: 'REQUESTED',
      startsAt: slot.toISOString(),
      hasStarted: false,
      scheduleIssue: null,
      rescheduledFrom: null,
      contact: { name: NAME, email: BOOKER_EMAIL, phone: PHONE },
      note: 'มา 2 คน',
      roomNumbers: [taken.number],
      rooms: [{ id: taken.id, number: taken.number, status: 'RESERVED' }],
      bookingId: null,
      standing: { history: { phone: { noShows: 1 }, email: { noShows: 0 } }, blocks: {} },
      bookerEmail: null,
    });
    await client.send('PUT', SCHEDULE, { visitsEnabled: false });
    const after = await client.ok<AdminVisitDetail>('GET', `/api/admin/visits/${visit.id}`);
    expect(after.scheduleIssue).toBe('VISITS_OFF');
    expect(errorOf(await client.send('GET', `/api/admin/visits/${room.id}`)).status).toBe(404);
  });

  it('AC-56: confirm, move, and cancel with a reason', async () => {
    const visit = await visitIn(t.db, slot);
    const confirmed = dataOf<AdminVisitDetail>(await act(visit.id, 'confirm'));
    expect(confirmed).toMatchObject({ status: 'CONFIRMED', decidedBy: { id: client.admin.id } });
    const to = (await slotOn(t.db, '15:00', 3)).toISOString();
    expect(errorOf(await act(visit.id, 'reschedule', {}))).toEqual(invalid('slotStartsAt'));
    const moved = dataOf<AdminVisitDetail>(await act(visit.id, 'reschedule', { slotStartsAt: to }));
    expect(moved).toMatchObject({ startsAt: to, rescheduledFrom: slot.toISOString() });
    expect(moved.bookerEmail).toMatchObject({ type: 'VISIT_RESCHEDULED', status: 'PENDING' });
    expect(errorOf(await act(visit.id, 'cancel', { reason: ' ' }))).toEqual(invalid('reason'));
    expect(errorOf(await act(visit.id, 'cancel'))).toMatchObject({ status: 400 });
    const cancelled = dataOf<AdminVisitDetail>(await act(visit.id, 'cancel', { reason: 'ก' }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'ก' });
    expect(errorOf(await act(visit.id, 'confirm'))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
  });

  it('AC-56: a result only after the start, and then a booking for the visitor', async () => {
    const visit = await visitIn(t.db, slot, { contactEmail: BOOKER_EMAIL, contactPhone: PHONE });
    const seen = await withRoom(t.db, visit);
    const form = { roomId: seen.id, moveInDate: await day(t.db, 1) };
    expect(errorOf(await act(visit.id, 'attended')).status).toBe(409);
    expect(errorOf(await act(visit.id, 'book', form))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
    await moveSlot(t.db, visit, -5, 25);
    const attended = dataOf<AdminVisitDetail>(await act(visit.id, 'attended'));
    expect(attended).toMatchObject({ status: 'ATTENDED', hasStarted: true, scheduleIssue: null });

    const other = await act(visit.id, 'book', { ...form, roomId: room.id });
    expect(errorOf(other)).toEqual(invalid('roomId'));
    await blockContact(t.db, client.admin.id, { kind: 'PHONE', value: PHONE, reason: 'ก' });
    expect(errorOf(await act(visit.id, 'book', form))).toMatchObject({ code: 'CONTACT_BLOCKED' });
    const booked = dataOf<AdminBookingDetail>(
      await act(visit.id, 'book', { ...form, confirmBlocked: true }),
      201,
    );
    expect(booked).toMatchObject({
      status: 'PENDING',
      source: 'VISIT',
      visitId: visit.id,
      contact: { email: BOOKER_EMAIL, phone: PHONE },
      createdBy: { id: client.admin.id },
    });
    const detail = await client.ok<AdminVisitDetail>('GET', `/api/admin/visits/${visit.id}`);
    expect(detail.bookingId).toBe(booked.id);
    expect(errorOf(await act(visit.id, 'book', { ...form, confirmBlocked: true }))).toMatchObject({
      code: 'ACTIVE_BOOKING_EXISTS',
    });
    expect(await t.db.$count(bookings)).toBe(1);
  });

  it('keeps contact details out of the log', async () => {
    const visit = await visitIn(t.db, slot, { contactEmail: BOOKER_EMAIL, contactName: NAME });
    await act(visit.id, 'confirm');
    await send();
    expect(client.api.logs()).not.toMatch(/sentinel/i);
  });
});

describe(SCHEDULE, () => {
  it('is empty at first, and answers with what is saved and whom it affects', async () => {
    await t.db.execute(sql`DELETE FROM visit_hours`);
    await t.db.update(settings).set({ visitsEnabled: false });
    expect(await client.ok('GET', SCHEDULE)).toEqual({
      visitsEnabled: false,
      slotMinutes: 30,
      capacityPerSlot: 2,
      horizonDays: 14,
      hours: [],
      closures: [],
      affectedVisits: [],
    });
    await openSchedule(t.db);
    const visit = await visitIn(t.db, slot, { contactName: NAME });
    const saved = await client.ok<AdminVisitSchedule>('PUT', SCHEDULE, {
      closures: [{ date: await day(t.db, 1), note: 'หยุด' }],
    });
    expect(saved.closures).toEqual([{ date: await day(t.db, 1), note: 'หยุด' }]);
    expect(saved.hours).toHaveLength(7);
    expect(saved.affectedVisits).toEqual([
      {
        id: visit.id,
        status: 'REQUESTED',
        startsAt: slot.toISOString(),
        endsAt: new Date(slot.getTime() + 30 * 60_000).toISOString(),
        contactName: NAME,
        issue: 'CLOSED_DAY',
      },
    ]);
    expect(await slotsOf(`?to=${await day(t.db, 1)}&from=${await day(t.db, 1)}`)).toEqual([]);
    expect(await t.db.select().from(visits).where(eq(visits.status, 'REQUESTED'))).toHaveLength(1);
  });

  it.each([
    [{ slotMinutes: 14 }, 'slotMinutes'],
    [{ capacityPerSlot: 21 }, 'capacityPerSlot'],
    [{ horizonDays: 0 }, 'horizonDays'],
    [{ slotMinutes: 180, hours: [{ weekday: 1, startTime: '10:00', endTime: '12:00' }] }, 'hours'],
    [{}, 'root'],
  ])('%j is 400', async (changes, field) => {
    expect(errorOf(await client.send('PUT', SCHEDULE, changes))).toEqual(invalid(field));
    expect(await client.audit()).toEqual([]);
  });
});
