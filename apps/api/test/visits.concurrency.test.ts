import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Database, type DbConnection } from '../src/db/client';
import { lockEmail, lockVisitSchedule } from '../src/db/lock-order';
import { rooms, visitHours, visitRooms, visits, visitSlots } from '../src/db/schema';
import { removeRooms } from '../src/modules/rooms/removal';
import { confirmVisitRequest, visitPayload } from '../src/modules/visits/confirm';
import { changeSchedule, readAdminSchedule } from '../src/modules/visits/schedule.service';
import {
  cancelVisit,
  cancelVisitByBooker,
  createVisit as create,
  markOutcome,
  rescheduleVisit,
} from '../src/modules/visits/service';
import { loadVisit } from '../src/notifications/items';
import { useTestDb } from './db';
import {
  emailSession,
  events,
  holdOpen,
  outcomeOf,
  releaseHeld,
  untilBlockedBy,
  untilWaiting,
} from './domain';
import { createAdmin, createRoom, createVisit, type Room } from './factories';
import { assertInvariants } from './invariants';
import { createTestVerification } from './verification-client';
import { moveSlot, newVisit, openSchedule, slotOn, visitIn, visitRow } from './visit-client';

/**
 * Every test makes the transactions really overlap: one is held open with its locks until the
 * others are seen waiting for it. Each runs on a connection of its own.
 */
const t = useTestDb();
let connection: DbConnection;
let db: Database;
beforeAll(() => {
  connection = createDb(t.url, { max: 14, applicationName: 'tew-resident-test-race' });
  db = connection.db;
});
afterAll(() => connection.close());

let adminId: string;
let room: Room;
beforeEach(async () => {
  await openSchedule(t.db);
  adminId = (await createAdmin(t.db)).id;
  room = await createRoom(t.db);
});
afterEach(async () => {
  await releaseHeld();
  await assertInvariants(t.db);
});

const request = (email: string, slot: Date) =>
  db.transaction((tx) => create(tx, newVisit(email, slot, [room.id])));
const people = (count: number) => Array.from({ length: count }, (_, i) => `v${i}@example.test`);

/** Starts all of them while `holder` keeps them waiting, then lets go. */
async function race(
  holder: Parameters<typeof holdOpen<unknown>>[1],
  actions: (() => Promise<unknown>)[],
): Promise<string[]> {
  const held = await holdOpen(db, holder);
  const outcomes = Promise.all(actions.map((action) => outcomeOf(action())));
  outcomes.catch(() => undefined); // Awaited below, unless the wait fails first.
  await untilWaiting(t.pool, actions.length);
  await held.commit();
  return outcomes;
}

const activeIn = async (slot: Date) => {
  const [counted] = await t.db
    .select({ active: sql<number>`count(*)::int` })
    .from(visits)
    .innerJoin(visitSlots, eq(visitSlots.id, visits.slotId))
    .where(
      sql`${visitSlots.startsAt} = ${slot.toISOString()} AND ${inArray(visits.status, ['REQUESTED', 'CONFIRMED'])}`,
    );
  return counted?.active;
};
const tally = (outcomes: string[], outcome: string) =>
  outcomes.filter((each) => each === outcome).length;

describe('AC-54: the last places of a slot', () => {
  it.each([
    [1, 'a slot nobody has asked for yet', false],
    [2, 'a slot nobody has asked for yet', false],
    [1, 'a slot that has its row', true],
  ])(
    '%i left in %s, 10 people: as many get in as there are places',
    async (left, _what, exists) => {
      await openSchedule(t.db, { visitCapacityPerSlot: left });
      const slot = await slotOn(t.db);
      if (exists) await visitIn(t.db, slot, { status: 'CANCELLED' });
      const outcomes = await race(
        (tx) =>
          exists ? tx.select().from(visitSlots).for('update') : lockVisitSchedule(tx, 'exclusive'),
        people(10).map((email) => () => request(email, slot)),
      );
      expect(tally(outcomes, 'ok')).toBe(left);
      expect(tally(outcomes, 'SLOT_FULL')).toBe(10 - left);
      expect(await activeIn(slot)).toBe(left);
    },
  );

  it('a reschedule and a new request for the last place: one of them, 10 rounds', async () => {
    for (let round = 1; round <= 10; round += 1) {
      const slot = await slotOn(t.db, '11:00', round);
      await visitIn(t.db, slot);
      const moving = await visitIn(t.db, await slotOn(t.db, '15:00', round));
      const outcomes = await race(
        (tx) => tx.select().from(visitSlots).where(eq(visitSlots.startsAt, slot)).for('update'),
        [
          () => rescheduleVisit(db, adminId, moving.id, slot),
          () => request(`round${round}@example.test`, slot),
        ],
      );
      expect(outcomes.sort()).toEqual(['SLOT_FULL', 'ok']);
      expect(await activeIn(slot)).toBe(2);
    }
  });

  it('two visits that trade slots do not wait for each other for ever, 10 rounds', async () => {
    for (let round = 1; round <= 10; round += 1) {
      const [a, b] = [await slotOn(t.db, '10:00', round), await slotOn(t.db, '11:00', round)];
      const [first, second] = [await visitIn(t.db, a), await visitIn(t.db, b)];
      const outcomes = await race(
        (tx) => lockVisitSchedule(tx, 'exclusive'),
        [
          () => rescheduleVisit(db, adminId, first.id, b),
          () => rescheduleVisit(db, adminId, second.id, a),
        ],
      );
      expect(outcomes).toEqual(['ok', 'ok']);
    }
  });

  it('a place counts as free only once the cancellation is saved', async () => {
    await openSchedule(t.db, { visitCapacityPerSlot: 1 });
    const slot = await slotOn(t.db);
    const visit = await visitIn(t.db, slot, { contactEmail: 'a@example.test' });
    const undone = await holdOpen(db, (tx) =>
      cancelVisitByBooker(tx, emailSession('a@example.test'), visit.id),
    );
    expect(await outcomeOf(request('b@example.test', slot))).toBe('SLOT_FULL');
    await undone.rollback();
    expect(await outcomeOf(request('b@example.test', slot))).toBe('SLOT_FULL');
    await cancelVisit(db, adminId, visit.id, 'ก');
    expect(await outcomeOf(request('b@example.test', slot))).toBe('ok');
  });

  it('a request waits for a visit that is moving away, and then gets its place', async () => {
    await openSchedule(t.db, { visitCapacityPerSlot: 1 });
    const slot = await slotOn(t.db);
    const visit = await visitIn(t.db, slot);
    const to = await slotOn(t.db, '15:00');
    const moving = await holdOpen(db, (tx) => rescheduleVisit(tx, adminId, visit.id, to));
    const next = outcomeOf(request('b@example.test', slot));
    await untilBlockedBy(t.pool, moving.tx);
    await moving.commit();
    expect(await next).toBe('ok');
  });
});

describe('AC-55: one email at once', () => {
  it('two slots: one visit', async () => {
    const slots = [await slotOn(t.db, '10:00'), await slotOn(t.db, '11:00')];
    const outcomes = await race(
      (tx) => lockEmail(tx, 'a@example.test'),
      slots.map((slot) => () => request('A@example.test', slot)),
    );
    expect(outcomes.sort()).toEqual(['ACTIVE_VISIT_EXISTS', 'ok']);
  });

  it('a new request while an admin gives a missed visit a new time: one of them', async () => {
    const missed = await createVisit(t.db, { contactEmail: 'a@example.test' });
    await moveSlot(t.db, missed, -60, -30);
    const [one, two] = [await slotOn(t.db, '10:00'), await slotOn(t.db, '11:00')];
    const outcomes = await race(
      (tx) => lockEmail(tx, 'a@example.test'),
      [() => rescheduleVisit(db, adminId, missed.id, one), () => request('a@example.test', two)],
    );
    expect(outcomes.sort()).toEqual(['ACTIVE_VISIT_EXISTS', 'ok']);
  });

  it('the link pressed twice, and the code as well: one visit', async () => {
    const v = createTestVerification(db, { VISIT: confirmVisitRequest });
    const email = 'a@example.test';
    const { verificationId: id } = await v.service.createRequest({
      purpose: 'VISIT',
      email,
      ip: '2001:db8::1',
      payload: visitPayload({
        slotStartsAt: (await slotOn(t.db)).toISOString(),
        roomIds: [room.id],
        contactName: 'ผู้นัด',
        contactPhone: '0812345678',
        note: null,
      }),
    });
    const { code, token } = await v.readMail(email);
    const outcomes = await race(
      (tx) => tx.execute(sql`SELECT 1 FROM email_verifications FOR UPDATE`),
      [
        () => v.service.confirmLink(token),
        () => v.service.confirmLink(token),
        () => v.service.confirmCode(id, code),
      ],
    );
    expect(tally(outcomes, 'ok')).toBe(1);
    expect(await t.db.$count(visits)).toBe(1);
  });
});

describe('the schedule changes while people choose', () => {
  it('a request waits for the change, and finds the slot gone', async () => {
    const change = await holdOpen(db, async (tx) => {
      await lockVisitSchedule(tx, 'exclusive');
      await tx.delete(visitHours);
    });
    const late = outcomeOf(request('a@example.test', await slotOn(t.db)));
    await untilBlockedBy(t.pool, change.tx);
    await change.commit();
    expect(await late).toBe('SLOT_FULL');
  });

  it('a change waits for a request, and then lists its visit', async () => {
    const slot = await slotOn(t.db);
    const asking = await holdOpen(db, (tx) =>
      create(tx, newVisit('a@example.test', slot, [room.id])),
    );
    const closing = changeSchedule(db, adminId, { visitsEnabled: false });
    await untilBlockedBy(t.pool, asking.tx);
    await asking.commit();
    await closing;
    expect((await readAdminSchedule(t.db)).affectedVisits).toMatchObject([
      { id: asking.result.id, issue: 'VISITS_OFF' },
    ]);
  });

  it('a lower capacity and longer slots at once with 6 requests: never more than allowed', async () => {
    const slot = await slotOn(t.db);
    await visitIn(t.db, await slotOn(t.db, '10:30'));
    const outcomes = await race(
      (tx) => lockVisitSchedule(tx, 'exclusive'),
      [
        () => changeSchedule(db, adminId, { slotMinutes: 60, capacityPerSlot: 2 }),
        ...people(6).map((email) => () => request(email, slot)),
      ],
    );
    expect(outcomes[0]).toBe('ok');
    // Before the change the half hour has two places; after it, the hour has one left.
    const placed = tally(outcomes.slice(1), 'ok');
    expect(placed).toBeGreaterThanOrEqual(1);
    expect(placed).toBeLessThanOrEqual(2);
    expect(tally(outcomes, 'SLOT_FULL')).toBe(6 - placed);
  });
});

it('shorter slots: a slot that reaches into the next one and that one, at once, 10 rounds', async () => {
  for (let round = 1; round <= 10; round += 1) {
    const [ten, half] = [await slotOn(t.db, '10:00', round), await slotOn(t.db, '10:30', round)];
    await visitIn(t.db, ten, { minutes: 60 });
    const outcomes = await race(
      (tx) => lockVisitSchedule(tx, 'exclusive'),
      [
        () => request(`ten${round}@example.test`, ten),
        () => request(`half${round}@example.test`, half),
      ],
    );
    expect(outcomes.sort()).toEqual(['SLOT_FULL', 'ok']);
  }
  expect((await readAdminSchedule(t.db)).affectedVisits).toEqual([]);
});

describe('the same visit at once', () => {
  it('cancelled by both sides, or cancelled and moved: the first one counts', async () => {
    const holdVisit = (id: string) => (tx: Parameters<typeof create>[0]) =>
      tx.select().from(visits).where(eq(visits.id, id)).for('update');
    const twice = await visitIn(t.db, await slotOn(t.db), { contactEmail: 'a@example.test' });
    const both = await race(holdVisit(twice.id), [
      () => cancelVisit(db, adminId, twice.id, 'ก'),
      () => cancelVisitByBooker(db, emailSession('a@example.test'), twice.id),
    ]);
    expect(both.sort()).toEqual(['INVALID_TRANSITION', 'ok']);
    expect(await events(t.db, twice.id)).toHaveLength(1);

    const visit = await visitIn(t.db, await slotOn(t.db, '12:00'));
    const to = await slotOn(t.db, '13:00');
    const moving = await holdOpen(db, (tx) => rescheduleVisit(tx, adminId, visit.id, to));
    const cancelling = outcomeOf(cancelVisit(db, adminId, visit.id, 'ก'));
    await untilBlockedBy(t.pool, moving.tx);
    await moving.commit();
    expect(await cancelling).toBe('ok');
    expect(await visitRow(t.db, visit.id)).toMatchObject({ status: 'CANCELLED', startsAt: to });
  });

  it('cancelled while an admin moves it: it stays cancelled, in its old slot', async () => {
    const from = await slotOn(t.db);
    const visit = await visitIn(t.db, from, { contactEmail: 'a@example.test' });
    const to = await slotOn(t.db, '13:00');
    const cancelling = await holdOpen(db, (tx) =>
      cancelVisitByBooker(tx, emailSession('a@example.test'), visit.id),
    );
    const moving = outcomeOf(rescheduleVisit(db, adminId, visit.id, to));
    await untilBlockedBy(t.pool, cancelling.tx);
    await cancelling.commit();
    expect(await moving).toBe('INVALID_TRANSITION');
    expect(await visitRow(t.db, visit.id)).toMatchObject({ status: 'CANCELLED', startsAt: from });
    expect(await events(t.db, visit.id)).toEqual(['VISIT_CANCELLED_BY_BOOKER']);
  });

  it('two results: one', async () => {
    const visit = await createVisit(t.db);
    await moveSlot(t.db, visit, -1, 29);
    const outcomes = await race(
      (tx) => tx.select().from(visits).where(eq(visits.id, visit.id)).for('update'),
      [
        () => markOutcome(db, adminId, visit.id, 'ATTENDED'),
        () => markOutcome(db, adminId, visit.id, 'NO_SHOW'),
      ],
    );
    expect(outcomes.sort()).toEqual(['INVALID_TRANSITION', 'ok']);
  });

  it('an email that is prepared while the visit moves tells the new time', async () => {
    const visit = await visitIn(t.db, await slotOn(t.db));
    const to = await slotOn(t.db, '15:00');
    const moving = await holdOpen(db, (tx) => rescheduleVisit(tx, adminId, visit.id, to));
    const loading = db.transaction((tx) => loadVisit(tx, visit.id));
    await untilBlockedBy(t.pool, moving.tx);
    await moving.commit();
    expect((await loading)?.startsAt).toEqual(to);
  });
});

describe('a room is archived or deleted while a visit is made', () => {
  const removal = { files: { deleteStored: () => Promise.resolve() } };

  it('the visit waits, and goes on with the rooms that are left', async () => {
    const other = await createRoom(t.db);
    const slot = await slotOn(t.db);
    const removing = await holdOpen(db, (tx) =>
      removeRooms({ db: tx, ...removal }, adminId, [room.id], {
        dryRun: false,
      }),
    );
    const asking = db.transaction((tx) =>
      create(tx, newVisit('a@example.test', slot, [room.id, other.id])),
    );
    await untilBlockedBy(t.pool, removing.tx);
    await removing.commit();
    const { id } = await asking;
    const kept = await t.db.select().from(visitRooms).where(eq(visitRooms.visitId, id));
    expect(kept.map(({ roomId }) => roomId)).toEqual([other.id]);
  });

  it('the removal waits, and then archives the room because of its visit', async () => {
    const slot = await slotOn(t.db);
    const asking = await holdOpen(db, (tx) =>
      create(tx, newVisit('a@example.test', slot, [room.id])),
    );
    const removing = removeRooms({ db, ...removal }, adminId, [room.id], { dryRun: false });
    await untilBlockedBy(t.pool, asking.tx);
    await asking.commit();
    expect((await removing).rooms).toMatchObject([{ result: 'ARCHIVED' }]);
    const [row] = await t.db.select().from(rooms).where(eq(rooms.id, room.id));
    expect(row?.archivedAt).not.toBeNull();
    expect(await visitRow(t.db, asking.result.id)).toMatchObject({ status: 'REQUESTED' });
  });
});
