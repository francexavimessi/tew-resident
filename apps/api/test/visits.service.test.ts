import { and, asc, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  bookings,
  manageTokens,
  rooms,
  settings,
  visitClosures,
  visitHours,
  visitRooms,
  visits,
  visitSlots,
} from '../src/db/schema';
import { createBooking as book } from '../src/modules/bookings/service';
import { cancelByBooker as cancelBooking } from '../src/modules/bookings/service';
import { blockContact } from '../src/modules/contacts/blocklist.service';
import { contactHistory } from '../src/modules/contacts/history';
import { confirmVisitRequest, visitPayload } from '../src/modules/visits/confirm';
import {
  changeSchedule,
  listSlots,
  readAdminSchedule,
} from '../src/modules/visits/schedule.service';
import {
  cancelVisit,
  cancelVisitByBooker,
  confirmVisit,
  createVisit as create,
  markOutcome,
  type NewVisit,
  rescheduleVisit,
} from '../src/modules/visits/service';
import { createToken } from '../src/security/tokens';
import { useTestDb } from './db';
import {
  audits,
  bookingRow,
  day,
  emailSession,
  errorOf,
  events,
  outcomeOf,
  roomStatus,
} from './domain';
import { createAdmin, createBooking, createRoom, createVisit, type Room } from './factories';
import { assertInvariants } from './invariants';
import { createTestNotifications } from './mail-capture';
import { BOOKER_EMAIL, createTestVerification } from './verification-client';
import {
  moveSlot,
  newVisit,
  openSchedule,
  slotOn,
  visitIn,
  visitRow,
  withRoom,
} from './visit-client';

const t = useTestDb();
const EMAIL = 'visitor@example.test';

let adminId: string;
let room: Room;
beforeEach(async () => {
  await openSchedule(t.db);
  adminId = (await createAdmin(t.db)).id;
  room = await createRoom(t.db);
});
afterEach(() => assertInvariants(t.db));

const request = (visit: NewVisit) => t.db.transaction((tx) => create(tx, visit));
const requestAt = async (email = EMAIL, time = '10:00', days = 1) =>
  request(newVisit(email, await slotOn(t.db, time, days), [room.id]));
const remainingAt = async (time: string, days = 1) => {
  const startsAt = (await slotOn(t.db, time, days)).toISOString();
  return (await listSlots(t.db)).find((slot) => slot.startsAt === startsAt)?.remaining;
};
const link = (visitId: string) =>
  t.db.insert(manageTokens).values({ visitId, tokenHash: createToken().hash });
const openLinks = (visitId: string) =>
  t.db.$count(
    manageTokens,
    and(eq(manageTokens.visitId, visitId), sql`${manageTokens.revokedAt} IS NULL`),
  );

describe('AC-54: the slots on offer', () => {
  it('follow the schedule, and a full one stays in the list with none left', async () => {
    await requestAt('a@example.test', '10:00');
    expect(await remainingAt('10:00')).toBe(1);
    await requestAt('b@example.test', '10:00');
    expect(await remainingAt('10:00')).toBe(0);
    expect(await remainingAt('10:30')).toBe(2);
    expect(await remainingAt('17:00')).toBeUndefined();
    expect(await remainingAt('16:30', 14)).toBe(2);
    expect(await remainingAt('10:00', 15)).toBeUndefined();
  });

  it('a cancelled visit gives its place back; other results never matter', async () => {
    const slot = await slotOn(t.db);
    for (const status of ['CANCELLED', 'ATTENDED', 'NO_SHOW'] as const) {
      await visitIn(t.db, slot, { status });
    }
    expect(await remainingAt('10:00')).toBe(2);
  });

  it('after a change of the grid, visits count in every slot they reach into', async () => {
    await visitIn(t.db, await slotOn(t.db, '10:30'));
    await visitIn(t.db, await slotOn(t.db, '12:00'));
    await changeSchedule(t.db, adminId, { slotMinutes: 45 });
    // 10:00–10:45, 10:45–11:30, 11:30–12:15, 12:15–13:00
    expect(await remainingAt('10:00')).toBe(1);
    expect(await remainingAt('10:45')).toBe(1);
    expect(await remainingAt('11:30')).toBe(1);
    expect(await remainingAt('12:15')).toBe(1);
    expect(await remainingAt('13:00')).toBe(2);
  });

  it('shorter slots never shorten a visit: no more people at once than allowed', async () => {
    await changeSchedule(t.db, adminId, { slotMinutes: 60 });
    const first = await requestAt('v1@example.test', '10:00');
    await changeSchedule(t.db, adminId, { slotMinutes: 30 });
    expect(await remainingAt('10:30')).toBe(1);
    const ten = await slotOn(t.db);
    const eleven = new Date(ten.getTime() + 3_600_000);
    // What is on offer is what a visitor gets: this slot keeps its end, others have the new length.
    const [offered, next] = await listSlots(t.db, { from: await day(t.db, 1) });
    const second = await requestAt('v2@example.test', '10:00');
    expect(offered).toMatchObject({
      startsAt: ten.toISOString(),
      endsAt: (await visitRow(t.db, second.id)).endsAt.toISOString(),
    });
    expect(next?.endsAt).toBe(eleven.toISOString());
    expect((await visitRow(t.db, first.id)).endsAt).toEqual(eleven);
    // The row of the slot has one end, so the second visit counts until 11:00 too.
    expect(await remainingAt('10:30')).toBe(0);
    for (const email of ['v3@example.test', 'v4@example.test']) {
      expect(await outcomeOf(requestAt(email, '10:30'))).toBe('SLOT_FULL');
    }
    expect(await outcomeOf(requestAt('v3@example.test', '11:00'))).toBe('ok');
    expect((await readAdminSchedule(t.db)).affectedVisits).toEqual([]);
  });

  it('a slot that still reaches into the next one is offered only while both have room', async () => {
    await changeSchedule(t.db, adminId, { slotMinutes: 60 });
    await requestAt('v1@example.test', '10:00');
    await changeSchedule(t.db, adminId, { slotMinutes: 30 });
    await requestAt('v2@example.test', '10:30');
    // Whoever joins at 10:00 stays until 11:00 by the row, and 10:30 is full.
    expect(await remainingAt('10:00')).toBe(0);
    expect(await outcomeOf(requestAt('v3@example.test', '10:00'))).toBe('SLOT_FULL');
    expect((await readAdminSchedule(t.db)).affectedVisits).toEqual([]);
  });

  it('a slot takes the new length once nobody is left in it', async () => {
    await changeSchedule(t.db, adminId, { slotMinutes: 60 });
    const { id } = await requestAt('v1@example.test', '10:00');
    await changeSchedule(t.db, adminId, { slotMinutes: 30 });
    await cancelVisit(t.db, adminId, id, 'ก');
    const next = await requestAt('v2@example.test', '10:00');
    const ten = await slotOn(t.db);
    expect((await visitRow(t.db, next.id)).endsAt).toEqual(new Date(ten.getTime() + 1_800_000));
    expect(await remainingAt('10:30')).toBe(2);
  });

  it('there are none while viewings are off or the day is closed', async () => {
    await t.db.insert(visitClosures).values({ date: await day(t.db, 1) });
    expect(await remainingAt('10:00')).toBeUndefined();
    expect(await remainingAt('10:00', 2)).toBe(2);
    await t.db.update(settings).set({ visitsEnabled: false });
    expect(await listSlots(t.db)).toEqual([]);
  });
});

describe('AC-55: a new visit', () => {
  it('holds no room: neither rooms nor bookings change', async () => {
    const more = [await createRoom(t.db), await createRoom(t.db)];
    const ids = [room, ...more].map(({ id }) => id);
    const before = await t.db.select().from(rooms).orderBy(asc(rooms.id));
    const slot = await slotOn(t.db);
    const { id } = await request(newVisit(EMAIL.toUpperCase(), slot, ids, { note: 'มา 2 คน' }));
    expect(await visitRow(t.db, id)).toMatchObject({
      status: 'REQUESTED',
      contactEmail: EMAIL,
      contactPhone: '0812345678',
      note: 'มา 2 คน',
      startsAt: slot,
      endsAt: new Date(slot.getTime() + 30 * 60_000),
    });
    expect(await t.db.$count(visitRooms, eq(visitRooms.visitId, id))).toBe(3);
    expect(await t.db.select().from(rooms).orderBy(asc(rooms.id))).toEqual(before);
    expect(await t.db.$count(bookings)).toBe(0);
    for (const roomId of ids) expect(await roomStatus(t.db, roomId)).toBe('AVAILABLE');
  });

  it('AC-32: is told to the admins and the visitor, and audited without contact details', async () => {
    const { id } = await requestAt();
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED']);
    const recorded = await audits(t.db, id);
    expect(recorded).toMatchObject([{ action: 'VISIT_CREATED', actorKind: 'BOOKER' }]);
    expect(JSON.stringify(recorded)).not.toMatch(/visitor@|0812345678|ผู้นัด/);
  });

  it('one upcoming visit per email, in any letter case, requested or confirmed', async () => {
    const { id } = await requestAt();
    expect(await outcomeOf(requestAt('VISITOR@example.test', '11:00'))).toBe('ACTIVE_VISIT_EXISTS');
    await confirmVisit(t.db, adminId, id);
    expect(await outcomeOf(requestAt(EMAIL, '11:00'))).toBe('ACTIVE_VISIT_EXISTS');
    expect(await outcomeOf(requestAt('other@example.test', '11:00'))).toBe('ok');
  });

  it('a visit counts until its slot ends, also without a result, and not after', async () => {
    const visit = await createVisit(t.db, { contactEmail: EMAIL });
    await moveSlot(t.db, visit, -29, 1);
    expect(await outcomeOf(requestAt())).toBe('ACTIVE_VISIT_EXISTS');
    // Over at this very moment: `now()` of any later transaction is past it.
    await moveSlot(t.db, visit, -30, 0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await outcomeOf(requestAt())).toBe('ok');
    expect((await visitRow(t.db, visit.id)).status).toBe('REQUESTED');
  });

  it('a finished or cancelled visit does not count, even in a future slot', async () => {
    for (const status of ['CANCELLED', 'ATTENDED', 'NO_SHOW'] as const) {
      await createVisit(t.db, { contactEmail: EMAIL, status });
    }
    expect(await outcomeOf(requestAt())).toBe('ok');
  });

  it('SLOT_FULL when it is full, not in the schedule, closed or past', async () => {
    const slot = await slotOn(t.db);
    await visitIn(t.db, slot);
    await visitIn(t.db, slot);
    const full = await errorOf(requestAt());
    expect(full).toMatchObject({ code: 'SLOT_FULL' });
    expect(full.message).toContain('เต็ม');
    for (const startsAt of [
      await slotOn(t.db, '10:10'),
      await slotOn(t.db, '09:30'),
      await slotOn(t.db, '10:00', 15),
      await slotOn(t.db, '10:00', -1),
    ]) {
      const error = await errorOf(request(newVisit(EMAIL, startsAt, [room.id])));
      expect(error).toMatchObject({ code: 'SLOT_FULL' });
      expect(error.message).not.toContain('เต็ม');
    }
    await t.db.update(settings).set({ visitsEnabled: false });
    expect(await outcomeOf(requestAt(EMAIL, '11:00'))).toBe('SLOT_FULL');
    // A refusal leaves nothing, no empty slot either.
    expect(await t.db.$count(visits)).toBe(2);
    expect(await t.db.$count(visitSlots)).toBe(1);
  });

  it('AC-53: a blocked contact learns only that, even with a visit of their own', async () => {
    await requestAt();
    await blockContact(t.db, adminId, { kind: 'PHONE', value: '0812345678', reason: 'ก' });
    expect(await outcomeOf(requestAt())).toBe('CONTACT_BLOCKED');
    expect(await outcomeOf(requestAt('new@example.test', '11:00'))).toBe('CONTACT_BLOCKED');
  });

  it('there is no cooldown after a cancelled booking (AC-51 is about bookings)', async () => {
    const booking = await createBooking(t.db, { contactEmail: EMAIL });
    await cancelBooking(t.db, emailSession(EMAIL), booking.id);
    expect(await outcomeOf(requestAt())).toBe('ok');
  });
});

describe('rooms that change after the form was sent', () => {
  it('booked or closed ones stay in the visit; archived or deleted ones drop out', async () => {
    const reserved = await createRoom(t.db);
    await createBooking(t.db, { roomId: reserved.id });
    const closed = await createRoom(t.db, { isUnderMaintenance: true });
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    const deleted = await createRoom(t.db);
    await t.db.delete(rooms).where(eq(rooms.id, deleted.id));
    const ids = [reserved, closed, archived, deleted].map(({ id }) => id);
    const { id } = await request(newVisit(EMAIL, await slotOn(t.db), ids));
    const kept = await t.db.select().from(visitRooms).where(eq(visitRooms.visitId, id));
    expect(kept.map(({ roomId }) => roomId).sort()).toEqual([reserved.id, closed.id].sort());
    expect(await roomStatus(t.db, reserved.id)).toBe('RESERVED');
  });

  it('with none left it is refused', async () => {
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    const visit = newVisit(EMAIL, await slotOn(t.db), [archived.id]);
    expect(await outcomeOf(request(visit))).toBe('ROOM_NOT_AVAILABLE');
    expect(await t.db.$count(visits)).toBe(0);
  });
});

describe('AC-56: what admins do', () => {
  it('confirm: REQUESTED only, and not after the slot', async () => {
    const { id } = await requestAt();
    await confirmVisit(t.db, adminId, id);
    expect(await visitRow(t.db, id)).toMatchObject({ status: 'CONFIRMED', decidedBy: adminId });
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED', 'VISIT_CONFIRMED']);
    expect(await outcomeOf(confirmVisit(t.db, adminId, id))).toBe('INVALID_TRANSITION');
    const late = await createVisit(t.db);
    await moveSlot(t.db, late, -60, -30);
    expect(await outcomeOf(confirmVisit(t.db, adminId, late.id))).toBe('INVALID_TRANSITION');
    expect(await outcomeOf(confirmVisit(t.db, adminId, room.id))).toBe('NOT_FOUND');
  });

  it('reschedule: confirms it at the new time and remembers the old one', async () => {
    const [from, to] = [await slotOn(t.db), await slotOn(t.db, '14:00', 2)];
    const { id } = await requestAt();
    await rescheduleVisit(t.db, adminId, id, to);
    expect(await visitRow(t.db, id)).toMatchObject({
      status: 'CONFIRMED',
      startsAt: to,
      rescheduledFrom: from,
      decidedBy: adminId,
    });
    expect(await remainingAt('10:00')).toBe(2);
    expect(await remainingAt('14:00', 2)).toBe(1);
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED', 'VISIT_RESCHEDULED']);
    expect((await audits(t.db, id)).map(({ action }) => action).sort()).toEqual([
      'VISIT_CREATED',
      'VISIT_RESCHEDULED',
    ]);
  });

  it('reschedule: refused into a full, unknown or the same slot, and nothing changes', async () => {
    const { id } = await requestAt();
    const full = await slotOn(t.db, '11:00');
    await visitIn(t.db, full);
    await visitIn(t.db, full);
    const move = (to: Date) => outcomeOf(rescheduleVisit(t.db, adminId, id, to));
    expect(await move(full)).toBe('SLOT_FULL');
    expect(await move(await slotOn(t.db, '11:10'))).toBe('SLOT_FULL');
    expect(await move(await slotOn(t.db))).toBe('VALIDATION');
    expect(await visitRow(t.db, id)).toMatchObject({
      status: 'REQUESTED',
      startsAt: await slotOn(t.db),
      rescheduledFrom: null,
    });
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED']);
  });

  it('reschedule: a missed visit can get a new time, unless there is another one by now', async () => {
    const missed = await createVisit(t.db, { contactEmail: EMAIL });
    await moveSlot(t.db, missed, -60, -30);
    const { id: next } = await requestAt();
    const to = await slotOn(t.db, '15:00');
    const move = () => outcomeOf(rescheduleVisit(t.db, adminId, missed.id, to));
    expect(await move()).toBe('ACTIVE_VISIT_EXISTS');
    await cancelVisit(t.db, adminId, next, 'ก');
    expect(await move()).toBe('ok');
  });

  it('reschedule: the visit itself takes no place in the slot it moves to', async () => {
    const visit = await visitIn(t.db, await slotOn(t.db, '10:30'));
    await visitIn(t.db, await slotOn(t.db, '10:30'));
    await changeSchedule(t.db, adminId, { slotMinutes: 60 });
    expect(await outcomeOf(requestAt())).toBe('SLOT_FULL');
    const move = rescheduleVisit(t.db, adminId, visit.id, await slotOn(t.db));
    expect(await outcomeOf(move)).toBe('ok');
  });

  it('cancel: with a reason, at any time before a result', async () => {
    const { id } = await requestAt();
    await link(id);
    expect(await outcomeOf(cancelVisit(t.db, adminId, id, '  '))).toBe('VALIDATION');
    await cancelVisit(t.db, adminId, id, ' ช่างเข้า ');
    expect(await visitRow(t.db, id)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'ช่างเข้า',
      cancelledBy: 'ADMIN',
      cancelledAt: expect.any(Date),
    });
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED', 'VISIT_CANCELLED_BY_ADMIN']);
    expect(await openLinks(id)).toBe(0);
    expect(JSON.stringify(await audits(t.db, id))).not.toContain('ช่างเข้า');
    const unanswered = await createVisit(t.db);
    await moveSlot(t.db, unanswered, -60, -30);
    expect(await outcomeOf(cancelVisit(t.db, adminId, unanswered.id, 'ก'))).toBe('ok');
  });

  it.each(['ATTENDED', 'NO_SHOW'] as const)(
    '%s: only once the slot has started',
    async (result) => {
      const visit = await createVisit(t.db, { contactEmail: EMAIL });
      await link(visit.id);
      await moveSlot(t.db, visit, 1, 31);
      expect(await outcomeOf(markOutcome(t.db, adminId, visit.id, result))).toBe(
        'INVALID_TRANSITION',
      );
      await moveSlot(t.db, visit, -1, 29);
      await markOutcome(t.db, adminId, visit.id, result);
      expect(await visitRow(t.db, visit.id)).toMatchObject({
        status: result,
        outcomeMarkedBy: adminId,
        outcomeMarkedAt: expect.any(Date),
      });
      expect(await openLinks(visit.id)).toBe(0);
      expect(await events(t.db, visit.id)).toEqual([]);
      expect(await audits(t.db, visit.id)).toMatchObject([{ action: `VISIT_${result}` }]);
      const history = await contactHistory(t.db, { email: EMAIL, phone: '0800000000' });
      expect(history.email.noShows).toBe(result === 'NO_SHOW' ? 1 : 0);
    },
  );

  it('nothing can follow a final status', async () => {
    const to = await slotOn(t.db, '11:00');
    for (const status of ['CANCELLED', 'ATTENDED', 'NO_SHOW'] as const) {
      const { id, contactEmail } = await createVisit(t.db, { status });
      for (const action of [
        () => confirmVisit(t.db, adminId, id),
        () => rescheduleVisit(t.db, adminId, id, to),
        () => cancelVisit(t.db, adminId, id, 'ก'),
        () => markOutcome(t.db, adminId, id, 'ATTENDED'),
        () => markOutcome(t.db, adminId, id, 'NO_SHOW'),
        () => cancelVisitByBooker(t.db, emailSession(contactEmail), id),
      ]) {
        expect(await outcomeOf(action()), status).toBe('INVALID_TRANSITION');
      }
      expect(await audits(t.db, id)).toEqual([]);
    }
  });

  it('book: only a room that is still free, and the visit keeps the booking', async () => {
    const visit = await createVisit(t.db, { contactEmail: EMAIL, status: 'ATTENDED' });
    const [free, taken, gone] = [
      await withRoom(t.db, visit),
      await withRoom(t.db, visit),
      await withRoom(t.db, visit),
    ];
    await createBooking(t.db, { roomId: taken.id });
    await t.db.update(rooms).set({ archivedAt: new Date() }).where(eq(rooms.id, gone.id));
    const moveInDate = await day(t.db, 1);
    const bookRoom = (roomId: string) =>
      t.db.transaction((tx) =>
        book(tx, { source: 'VISIT', visitId: visit.id, adminId, roomId, moveInDate }),
      );
    expect(await outcomeOf(bookRoom(taken.id))).toBe('ROOM_NOT_AVAILABLE');
    expect(await outcomeOf(bookRoom(gone.id))).toBe('ROOM_NOT_AVAILABLE');
    expect(await outcomeOf(bookRoom(room.id))).toBe('VALIDATION');
    const { id } = await bookRoom(free.id);
    expect(await bookingRow(t.db, id)).toMatchObject({ status: 'PENDING', source: 'VISIT' });
    expect((await visitRow(t.db, visit.id)).bookingId).toBe(id);
  });
});

describe('AC-55: cancelling by the visitor', () => {
  it('works for their own visit until it starts, and then they can ask for another', async () => {
    const { id } = await requestAt();
    await link(id);
    const cancel = (email = EMAIL) => outcomeOf(cancelVisitByBooker(t.db, emailSession(email), id));
    expect(await cancel('other@example.test')).toBe('NOT_FOUND');
    expect(await cancel()).toBe('ok');
    expect(await visitRow(t.db, id)).toMatchObject({ status: 'CANCELLED', cancelledBy: 'BOOKER' });
    expect(await events(t.db, id)).toEqual(['VISIT_CREATED', 'VISIT_CANCELLED_BY_BOOKER']);
    expect(await openLinks(id)).toBe(0);
    expect(await cancel()).toBe('INVALID_TRANSITION');
    expect(await outcomeOf(requestAt())).toBe('ok');
  });

  it('not once it has started: that is for the dorm to record', async () => {
    const visit = await createVisit(t.db, { contactEmail: EMAIL, status: 'CONFIRMED' });
    await moveSlot(t.db, visit, 0, 30);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const error = await errorOf(cancelVisitByBooker(t.db, emailSession(EMAIL), visit.id));
    expect(error.code).toBe('INVALID_TRANSITION');
    expect(error.message).toContain('ติดต่อหอพัก');
  });
});

describe('AC-54: changing the schedule', () => {
  const affected = async () =>
    (await readAdminSchedule(t.db)).affectedVisits.map(({ id, issue }) => [id, issue]);

  it('saves only what differs, with one audit row that names the fields', async () => {
    const hours = [
      { weekday: 1, startTime: '13:00', endTime: '17:00' },
      { weekday: 1, startTime: '10:00', endTime: '12:00' },
    ];
    const closures = [{ date: '2030-12-31', note: 'สิ้นปี' }];
    await changeSchedule(t.db, adminId, { slotMinutes: 45, capacityPerSlot: 2, hours, closures });
    await changeSchedule(t.db, adminId, { slotMinutes: 45, hours: [...hours].reverse(), closures });
    expect(await readAdminSchedule(t.db)).toEqual({
      visitsEnabled: true,
      slotMinutes: 45,
      capacityPerSlot: 2,
      horizonDays: 14,
      hours: [...hours].reverse(),
      closures,
      affectedVisits: [],
    });
    const recorded = await t.db.execute(sql`SELECT action, entity, data FROM audit_logs`);
    expect(recorded.rows).toEqual([
      {
        action: 'VISIT_SCHEDULE_UPDATED',
        entity: 'settings',
        data: { fields: ['closures', 'hours', 'slotMinutes'] },
      },
    ]);
  });

  it('refuses a range too short for one slot, whichever of the two is sent', async () => {
    const hours = [{ weekday: 1, startTime: '10:00', endTime: '11:00' }];
    const change = (changes: Parameters<typeof changeSchedule>[2]) =>
      outcomeOf(changeSchedule(t.db, adminId, changes));
    expect(await change({ hours, slotMinutes: 61 })).toBe('VALIDATION');
    expect(await change({ hours })).toBe('ok');
    expect(await change({ slotMinutes: 90 })).toBe('VALIDATION');
    expect(await change({ hours: [], slotMinutes: 90 })).toBe('ok');
    expect(await t.db.$count(visitHours)).toBe(0);
  });

  it('keeps every visit, and lists those it no longer fits', async () => {
    const early = await visitIn(t.db, await slotOn(t.db, '10:00', 1));
    const later = await visitIn(t.db, await slotOn(t.db, '14:00', 2), { status: 'CONFIRMED' });
    const third = await visitIn(t.db, await slotOn(t.db, '14:00', 2));
    const past = await visitIn(t.db, await slotOn(t.db, '10:00', 3));
    await moveSlot(t.db, past, -60, -30);
    await visitIn(t.db, await slotOn(t.db, '14:00', 2), { status: 'CANCELLED' });
    const before = await t.db.select().from(visits).orderBy(asc(visits.id));
    expect(await affected()).toEqual([]);

    // Another grid and a nearer horizon are no trouble: the dorm is open at that time.
    await changeSchedule(t.db, adminId, { slotMinutes: 45, horizonDays: 1 });
    expect(await affected()).toEqual([]);

    await changeSchedule(t.db, adminId, { capacityPerSlot: 1 });
    expect((await affected()).sort()).toEqual(
      [
        [later.id, 'OVER_CAPACITY'],
        [third.id, 'OVER_CAPACITY'],
      ].sort(),
    );
    const afternoons = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startTime: '13:00',
      endTime: '17:00',
    }));
    await changeSchedule(t.db, adminId, { capacityPerSlot: 2, hours: afternoons });
    expect(await affected()).toEqual([[early.id, 'OUTSIDE_HOURS']]);
    const closures = [{ date: await day(t.db, 2), note: null }];
    await changeSchedule(t.db, adminId, { closures });
    expect((await affected()).map(([, issue]) => issue)).toEqual([
      'OUTSIDE_HOURS',
      'CLOSED_DAY',
      'CLOSED_DAY',
    ]);
    await changeSchedule(t.db, adminId, { visitsEnabled: false });
    expect((await affected()).map(([, issue]) => issue)).toEqual([
      'VISITS_OFF',
      'VISITS_OFF',
      'VISITS_OFF',
    ]);
    expect(await t.db.select().from(visits).orderBy(asc(visits.id))).toEqual(before);
  });

  it('visits it no longer fits can still be confirmed, cancelled and marked', async () => {
    const [a, b, c] = [await createVisit(t.db), await createVisit(t.db), await createVisit(t.db)];
    await changeSchedule(t.db, adminId, { visitsEnabled: false, hours: [] });
    expect(await outcomeOf(confirmVisit(t.db, adminId, a.id))).toBe('ok');
    expect(await outcomeOf(cancelVisit(t.db, adminId, b.id, 'ก'))).toBe('ok');
    await moveSlot(t.db, c, -1, 29);
    expect(await outcomeOf(markOutcome(t.db, adminId, c.id, 'ATTENDED'))).toBe('ok');
  });
});

describe('a verified request', () => {
  const verification = () => createTestVerification(t.db, { VISIT: confirmVisitRequest });
  async function requested(slot: Date, roomIds = [room.id]) {
    const v = verification();
    const { verificationId: id } = await v.service.createRequest({
      purpose: 'VISIT',
      email: BOOKER_EMAIL,
      ip: '2001:db8::1',
      payload: visitPayload({
        slotStartsAt: slot.toISOString(),
        roomIds,
        contactName: 'ผู้นัด',
        contactPhone: '0812345678',
        note: null,
      }),
    });
    return { ...v, id, ...(await v.readMail()) };
  }

  it('becomes a visit once, by code or link', async () => {
    const v = await requested(await slotOn(t.db));
    const { result, session } = await v.service.confirmLink(v.token);
    expect(result).toEqual({ outcome: 'VISIT_CREATED', visitId: expect.any(String) });
    expect(session?.scope).toBe('EMAIL');
    expect(await outcomeOf(v.service.confirmLink(v.token))).toBe('LINK_EXPIRED');
    expect(await outcomeOf(v.service.confirmCode(v.id, v.code))).toBe('CODE_EXPIRED');
    expect(await t.db.$count(visits)).toBe(1);
    const { consentAt, emailVerifiedAt } = await visitRow(t.db, result.visitId ?? '');
    expect(consentAt.getTime()).toBeLessThan(emailVerifiedAt.getTime() + 1000);
  });

  it('SLOT_FULL comes with the next three free slots', async () => {
    const at = async (time: string, days = 1) => (await slotOn(t.db, time, days)).toISOString();
    const v = await requested(await slotOn(t.db, '16:00'));
    for (const time of ['16:00', '16:30']) {
      await visitIn(t.db, await slotOn(t.db, time));
      await visitIn(t.db, await slotOn(t.db, time));
    }
    await visitIn(t.db, await slotOn(t.db, '10:00', 2));
    const { result, session } = await v.service.confirmCode(v.id, v.code);
    expect(result.outcome).toBe('SLOT_FULL');
    expect(result.nextSlots?.map(({ startsAt, remaining }) => [startsAt, remaining])).toEqual([
      [await at('10:00', 2), 1],
      [await at('10:30', 2), 2],
      [await at('11:00', 2), 2],
    ]);
    expect(session).not.toBeNull();
    expect(await v.service.status(v.id)).toEqual({ status: 'VERIFIED', outcome: 'SLOT_FULL' });
  });

  it('near the end of the horizon the nearest earlier slots fill up the three', async () => {
    const v = await requested(await slotOn(t.db, '16:30', 14));
    await visitIn(t.db, await slotOn(t.db, '16:30', 14));
    await visitIn(t.db, await slotOn(t.db, '16:30', 14));
    const { result } = await v.service.confirmCode(v.id, v.code);
    expect(result.nextSlots?.map(({ startsAt }) => startsAt)).toEqual([
      (await slotOn(t.db, '15:00', 14)).toISOString(),
      (await slotOn(t.db, '15:30', 14)).toISOString(),
      (await slotOn(t.db, '16:00', 14)).toISOString(),
    ]);
  });

  it('viewings switched off meanwhile: refused, with nothing to choose from', async () => {
    const v = await requested(await slotOn(t.db));
    await t.db.update(settings).set({ visitsEnabled: false });
    const { result } = await v.service.confirmCode(v.id, v.code);
    expect(result).toMatchObject({ outcome: 'SLOT_FULL', nextSlots: [] });
    expect(result.message).toContain('ไม่เปิดรับนัด');
  });

  it('another visit by now: says so here, but not to whoever only knows the id', async () => {
    const v = await requested(await slotOn(t.db));
    await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    const { result } = await v.service.confirmCode(v.id, v.code);
    expect(result).toEqual({ outcome: 'ACTIVE_VISIT_EXISTS', message: expect.any(String) });
    expect(await v.service.status(v.id)).toEqual({ status: 'VERIFIED', outcome: 'NOT_COMPLETED' });
  });

  it('no room left: other rooms are offered', async () => {
    const other = await createRoom(t.db);
    const v = await requested(await slotOn(t.db));
    await t.db.update(rooms).set({ archivedAt: new Date() }).where(eq(rooms.id, room.id));
    const { result } = await v.service.confirmCode(v.id, v.code);
    expect(result.outcome).toBe('ROOM_NOT_AVAILABLE');
    expect(result.alternatives?.map(({ number }) => number)).toEqual([other.number]);
  });
});

describe('AC-47: the emails', () => {
  it('about a new time show the old one as well', async () => {
    const n = createTestNotifications(t.db);
    const { id } = await requestAt();
    await n.runOnce();
    await rescheduleVisit(t.db, adminId, id, await slotOn(t.db, '14:30', 2));
    await n.runOnce();
    const mail = n.mail.to(EMAIL).at(-1);
    expect(mail?.subject).toContain('เลื่อนนัด');
    expect(mail?.text).toContain('10:00 น.');
    expect(mail?.text).toContain('14:30 น.');
    expect(mail?.text).toContain('/my/bookings#m=');
  });

  it('go out for confirming and cancelling, with the reason of the dorm', async () => {
    const n = createTestNotifications(t.db);
    const { id } = await requestAt();
    await n.runOnce();
    await confirmVisit(t.db, adminId, id);
    await n.runOnce();
    await cancelVisit(t.db, adminId, id, 'ช่างเข้าซ่อม');
    await n.runOnce();
    const sent = n.mail.to(EMAIL);
    expect(sent.map(({ subject }) => subject.split(' – ')[0])).toEqual([
      'ได้รับคำขอนัดดูห้องแล้ว',
      'ยืนยันนัดดูห้องแล้ว',
      'ยกเลิกนัดดูห้องแล้ว',
    ]);
    expect(sent.at(-1)?.text).toContain('ช่างเข้าซ่อม');
  });
});
