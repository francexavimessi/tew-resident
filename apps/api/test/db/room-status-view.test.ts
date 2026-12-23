import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { rooms } from '../../src/db/schema';
import { roomStatusView } from '../../src/db/views';
import { useTestDb } from '../db';
import { createBooking, createRoom, createTenancy } from '../factories';
import { assertInvariants } from '../invariants';

const t = useTestDb();

async function statusOf(roomId: string) {
  const rows = await t.db.select().from(roomStatusView).where(eq(roomStatusView.roomId, roomId));
  return rows.map((row) => row.status);
}

/** Puts a room under maintenance. */
async function setMaintenance(roomId: string) {
  await t.db.update(rooms).set({ isUnderMaintenance: true }).where(eq(rooms.id, roomId));
}

describe('room_status_view (R3)', () => {
  it('shows a room with no booking, tenancy or maintenance as AVAILABLE', async () => {
    const room = await createRoom(t.db);
    expect(await statusOf(room.id)).toEqual(['AVAILABLE']);
  });

  it('shows a room with a PENDING booking still on hold as RESERVED', async () => {
    const booking = await createBooking(t.db, { holdExpiresAt: sql`now() + interval '1 minute'` });
    expect(await statusOf(booking.roomId)).toEqual(['RESERVED']);
    await assertInvariants(t.db);
  });

  it('shows a room as AVAILABLE once the PENDING hold has passed, before any sweep (AC-14)', async () => {
    const booking = await createBooking(t.db, { holdExpiresAt: sql`now() - interval '1 second'` });
    expect(await statusOf(booking.roomId)).toEqual(['AVAILABLE']);
  });

  it('shows a room with an APPROVED booking as RESERVED, whatever its hold time', async () => {
    const booking = await createBooking(t.db, {
      status: 'APPROVED',
      holdExpiresAt: sql`now() - interval '1 day'`,
    });
    expect(await statusOf(booking.roomId)).toEqual(['RESERVED']);
  });

  it.each([
    { status: 'REJECTED', rejectReason: 'ห้องไม่ว่าง' },
    { status: 'CANCELLED', cancelReason: 'เปลี่ยนใจ' },
    { status: 'EXPIRED' },
    { status: 'CHECKED_IN' },
  ] as const)('ignores a $status booking', async (finished) => {
    const booking = await createBooking(t.db, finished);
    expect(await statusOf(booking.roomId)).toEqual(['AVAILABLE']);
  });

  it('shows a room with an ACTIVE tenancy as OCCUPIED', async () => {
    const tenancy = await createTenancy(t.db);
    expect(await statusOf(tenancy.roomId)).toEqual(['OCCUPIED']);
    await assertInvariants(t.db);
  });

  it('ignores an ENDED tenancy', async () => {
    const tenancy = await createTenancy(t.db, { status: 'ENDED', endDate: '2027-06-30' });
    expect(await statusOf(tenancy.roomId)).toEqual(['AVAILABLE']);
  });

  it('shows a room under maintenance as MAINTENANCE', async () => {
    const room = await createRoom(t.db, { isUnderMaintenance: true });
    expect(await statusOf(room.id)).toEqual(['MAINTENANCE']);
  });

  it('puts an ACTIVE tenancy before a booking and maintenance, and a booking before maintenance', async () => {
    const occupied = await createTenancy(t.db);
    await setMaintenance(occupied.roomId);
    const reserved = await createBooking(t.db);
    await setMaintenance(reserved.roomId);

    expect(await statusOf(occupied.roomId)).toEqual(['OCCUPIED']);
    expect(await statusOf(reserved.roomId)).toEqual(['RESERVED']);
  });

  it('leaves archived rooms out', async () => {
    const room = await createRoom(t.db);
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.id, room.id));
    expect(await statusOf(room.id)).toEqual([]);
  });

  it('lists every live room once, typed as the room_status enum', async () => {
    await createRoom(t.db);
    await createBooking(t.db);
    await createTenancy(t.db);
    const { rows } = await t.pool.query<{ rooms: number; listed: number; type: string }>(
      `SELECT (SELECT count(*)::int FROM rooms) AS rooms,
              (SELECT count(DISTINCT room_id)::int FROM room_status_view) AS listed,
              (SELECT DISTINCT pg_typeof(status)::text FROM room_status_view) AS type`,
    );
    expect(rows).toEqual([{ rooms: 3, listed: 3, type: 'room_status' }]);
  });
});
