import type { Dashboard } from '@tew-resident/shared/schemas/dashboard';
import type { RoomStatus } from '@tew-resident/shared/room-status';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bookings, rooms } from '../src/db/schema';
import { useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { createBooking, createFloor, createRoom, createTenancy, createVisit } from './factories';
import { queriesOf } from './query-log';

const t = useTestDb();
const client = useAdminApi(t);
afterEach(() => vi.restoreAllMocks());
const read = () => client.ok<Dashboard>('GET', '/api/admin/dashboard');

const byStatus = (counts: Partial<Record<RoomStatus, number>> = {}) => ({
  ...{ AVAILABLE: 0, RESERVED: 0, OCCUPIED: 0, MAINTENANCE: 0 },
  ...counts,
});

/** The same numbers, counted one by one. */
async function counted() {
  const one = async (query: ReturnType<typeof sql>) =>
    (await t.db.execute<{ n: number }>(query)).rows[0]?.n;
  const of = (status: RoomStatus) =>
    one(sql`SELECT count(*)::int AS n FROM room_status_view WHERE status = ${status}`);
  return {
    total: await one(sql`SELECT count(*)::int AS n FROM rooms WHERE archived_at IS NULL`),
    byStatus: {
      AVAILABLE: await of('AVAILABLE'),
      RESERVED: await of('RESERVED'),
      OCCUPIED: await of('OCCUPIED'),
      MAINTENANCE: await of('MAINTENANCE'),
    },
    pending: await one(sql`SELECT count(*)::int AS n FROM bookings
      WHERE status = 'PENDING' AND hold_expires_at > now()`),
  };
}

async function expectSameAsDatabase() {
  const shown = await read();
  const { pending, ...all } = await counted();
  expect(shown.rooms).toEqual(all);
  expect(shown.pendingBookings).toBe(pending);
  return shown;
}

describe('GET /api/admin/dashboard (AC-25)', () => {
  it('counts nothing without rooms', async () => {
    const res = await client.send('GET', '/api/admin/dashboard');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      data: {
        rooms: { total: 0, byStatus: byStatus() },
        ...{ occupancyPercent: 0, pendingBookings: 0, floors: [] },
      },
    });
  });

  it('counts rooms by status, in all and by floor, as they are at this moment', async () => {
    const [low, high] = [
      await createFloor(t.db, { number: 1, label: 'ชั้น 1' }),
      await createFloor(t.db, { number: 2, label: 'ชั้น 2' }),
    ];
    const empty = await createFloor(t.db, { number: 3, label: 'ชั้น 3' });
    await createFloor(t.db, { archivedAt: new Date() });
    const on = async (floorId: string) => (await createRoom(t.db, { floorId })).id;
    const booking = await createBooking(t.db, { roomId: await on(low.id) });
    await createBooking(t.db, { roomId: await on(low.id), status: 'APPROVED' });
    await createTenancy(t.db, { roomId: await on(high.id) });
    await createRoom(t.db, { floorId: high.id, isUnderMaintenance: true });
    await createRoom(t.db, { floorId: high.id });
    const spare = await createRoom(t.db, { floorId: high.id });
    await createRoom(t.db, { floorId: high.id, archivedAt: new Date() });
    await createVisit(t.db);

    const shown = await expectSameAsDatabase();
    expect(shown).toEqual({
      rooms: {
        total: 6,
        byStatus: { AVAILABLE: 2, RESERVED: 2, OCCUPIED: 1, MAINTENANCE: 1 },
      },
      occupancyPercent: 16.7,
      pendingBookings: 1,
      floors: [
        { id: empty.id, number: 3, label: 'ชั้น 3', rooms: { total: 0, byStatus: byStatus() } },
        {
          ...{ id: high.id, number: 2, label: 'ชั้น 2' },
          rooms: { total: 4, byStatus: byStatus({ AVAILABLE: 2, OCCUPIED: 1, MAINTENANCE: 1 }) },
        },
        {
          ...{ id: low.id, number: 1, label: 'ชั้น 1' },
          rooms: { total: 2, byStatus: byStatus({ RESERVED: 2 }) },
        },
      ],
    });

    // A hold that has ended counts as over before the sweep.
    await t.db
      .update(bookings)
      .set({ holdExpiresAt: sql`now() - interval '1 minute'` })
      .where(eq(bookings.id, booking.id));
    await client.ok('DELETE', `/api/admin/rooms/${spare.id}`);
    expect(await expectSameAsDatabase()).toMatchObject({
      ...{ pendingBookings: 0, rooms: { total: 5, byStatus: { AVAILABLE: 2, RESERVED: 1 } } },
    });
  });

  it('comes from one moment, also when rooms are booked between its queries', async () => {
    const free: string[] = [];
    for (let n = 0; n < 6; n += 1) free.push((await createRoom(t.db)).id);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called below with the right `this`
    const original = pg.Client.prototype.query as (...args: unknown[]) => Promise<unknown>;
    const reads = /from "(floors|rooms|bookings)"/i;
    let isBooking = false;
    let booked = 0;
    // One more booking after every query of the dashboard, whatever their order is.
    const bookAfterRead = async (connection: pg.Client, args: unknown[]) => {
      const result = await original.apply(connection, args);
      const [query] = args as [string | { text: string }];
      if (!isBooking && reads.test(typeof query === 'string' ? query : query.text)) {
        isBooking = true;
        const roomId = free.pop();
        if (roomId === undefined) throw new Error('more queries than rooms');
        await createBooking(t.db, { roomId });
        booked += 1;
        isBooking = false;
      }
      return result;
    };
    vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
      this: pg.Client,
      ...args: unknown[]
    ): unknown {
      return bookAfterRead(this, args);
    });
    const shown = await read();
    vi.restoreAllMocks();
    expect(booked).toBeGreaterThan(1);
    expect(shown.pendingBookings).toBe(shown.rooms.byStatus.RESERVED);
    expect((await read()).pendingBookings).toBe(booked);
  });

  it('takes as many queries for 20 rooms as for one', async () => {
    await createRoom(t.db);
    const one = await queriesOf(read);
    for (let n = 0; n < 19; n += 1) await createRoom(t.db);
    const many = await queriesOf(read);
    expect(many.result.rooms.total).toBe(20);
    expect(many.queries).toHaveLength(one.queries.length);
    expect(await t.db.$count(rooms)).toBe(20);
  });
});
