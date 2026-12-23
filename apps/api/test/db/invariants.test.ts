import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { rooms, users } from '../../src/db/schema';
import { useTestDb } from '../db';
import { createAdmin, createBooking, createRoom, createTenancy } from '../factories';
import { assertInvariants, findInvariantViolations } from '../invariants';

const t = useTestDb();

describe('invariants', () => {
  it('pass on consistent data in every room status', async () => {
    await createRoom(t.db);
    await createRoom(t.db, { isUnderMaintenance: true });
    await createBooking(t.db);
    await createBooking(t.db, { status: 'APPROVED' });
    await createTenancy(t.db);
    await expect(assertInvariants(t.db)).resolves.toBeUndefined();
  });

  it('report a room with both an ACTIVE tenancy and an active booking', async () => {
    const tenancy = await createTenancy(t.db);
    await createBooking(t.db, { roomId: tenancy.roomId, status: 'APPROVED' });
    expect(await findInvariantViolations(t.db)).toEqual([
      expect.objectContaining({
        invariant: 'room_with_tenancy_and_active_booking',
        ids: [tenancy.roomId],
      }),
    ]);
    await expect(assertInvariants(t.db)).rejects.toThrow(/room_with_tenancy_and_active_booking/);
  });

  it('report a tenant who is an ADMIN or an inactive resident', async () => {
    const admin = await createAdmin(t.db);
    await createTenancy(t.db, { userId: admin.id });
    const resident = await createTenancy(t.db);
    await t.db.update(users).set({ isActive: false }).where(eq(users.id, resident.userId));

    expect(await findInvariantViolations(t.db)).toEqual([
      expect.objectContaining({
        invariant: 'tenant_not_active_resident',
        ids: [admin.id, resident.userId].sort(),
      }),
    ]);
  });

  it('report an archived room that still has an active booking', async () => {
    const booking = await createBooking(t.db);
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.id, booking.roomId));
    expect(await findInvariantViolations(t.db)).toEqual([
      expect.objectContaining({ invariant: 'archived_room_in_use', ids: [booking.roomId] }),
    ]);
  });

  it('never put contact details in the report', async () => {
    const tenancy = await createTenancy(t.db);
    const booking = await createBooking(t.db, { roomId: tenancy.roomId, status: 'APPROVED' });
    const error = await assertInvariants(t.db).catch((caught: unknown) => caught);
    expect(String(error)).not.toContain(booking.contactEmail);
    expect(String(error)).not.toContain(booking.contactPhone);
  });
});
