import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { Transaction } from './client';
import { floors, users } from './schema';

/**
 * The one order in which transactions lock what they share. Skip what you do not need, but never
 * go back up: two transactions that lock in opposite orders wait for each other for ever.
 *
 *   1. the row of the verification request,    verification/service.ts
 *      then the wrong codes of its email       countWrongCode there (an advisory lock)
 *   2. the email                               lockEmail
 *   3. the schedule of viewings, then slots    lockVisitSchedule, visits/place.ts
 *      by start, then the visit                visits/transition.ts, bookings/service.ts
 *   4. the floor, by id if there are several   lockFloors, keepLiveFloor
 *   5. the room, by id if there are several    lockRoom (room-lock.ts), rooms/removal.ts
 *   6. bookings and tenancies, bookings by id  the guarded UPDATE, expire.ts
 *   7. the room type, then tags by id, then    rooms/choices.ts, catalog/choose-amenities.ts,
 *      amenities by id                         rooms/photos.service.ts
 *   8. accounts: admins by id, then residents  lockActingAdmin, lockActorAndAccount,
 *                                              tenancies/account.ts, users/service.ts
 *   9. files, by id                            jobs/delete-files.ts
 *
 * 3: whoever puts a visit into a slot shares the schedule and locks the slot; whoever changes the
 * schedule has it alone. So a visit is either made by the old schedule, and the change sees it, or
 * by the new one. What only ends or confirms a visit locks the visit and nothing before it.
 *
 * 4: whoever removes or restores a floor locks it FOR UPDATE; whoever puts a room on it keeps it
 * there with KEY SHARE. So a room that comes to a floor is either seen by the removal, or finds the
 * floor gone. Taking a room off a floor needs no lock: the removal checks the floor of every room
 * again once it has the room.
 *
 * 5: whoever changes a booking, a tenancy or the maintenance flag holds the room. The one exception
 * is an ended hold (expire.ts), which can be of another room: there the booking row itself, and a
 * condition on its status in every UPDATE, keep the two apart.
 *
 * 8: every audit row refers to the admin who acts, and that reference locks the admin's row a
 * little (KEY SHARE). Closing an account locks all admins and then the account. So a transaction
 * that locks the account of a resident locks the acting admin first, and one that locks the account
 * of an admin, the own one too, takes both by id (`lockActorAndAccount`).
 *
 * 9: saving a reference to a file locks its row a little (KEY SHARE), at any point of a transaction.
 * That cannot be part of a circle: what deletes files that nothing refers to locks nothing after
 * them, and skips every row that is locked. The background jobs (jobs/) delete in short
 * transactions and skip locked rows in general; each job has an advisory lock before all of these.
 */

/**
 * One at a time for everything that depends on what an email has booked or visited (AC-11, AC-51,
 * AC-54), until `tx` ends. `email` in any letter case.
 */
export async function lockEmail(tx: Transaction, email: string): Promise<void> {
  const key = `email:${email.toLowerCase()}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/**
 * The schedule of viewings (3), until `tx` ends: `exclusive` to change it, `share` to put a visit
 * into one of its slots. Read the schedule after this, not before.
 */
export async function lockVisitSchedule(
  tx: Transaction,
  mode: 'share' | 'exclusive',
): Promise<void> {
  const key = sql`hashtextextended('visit-schedule', 0)`;
  await tx.execute(
    mode === 'share'
      ? sql`SELECT pg_advisory_xact_lock_shared(${key})`
      : sql`SELECT pg_advisory_xact_lock(${key})`,
  );
}

/** Before the account of a resident (8). Keeps the admin from being closed, not from acting. */
export async function lockActingAdmin(tx: Transaction, adminId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, adminId)).for('key share');
}

/**
 * The acting admin, as `lockActingAdmin`, and the account to change, FOR UPDATE, in the order of
 * (8). Reads the roles first, which never change. An account that does not exist is not an error.
 */
export async function lockActorAndAccount(
  tx: Transaction,
  adminId: string,
  userId: string,
): Promise<void> {
  const accounts = await tx
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, [adminId, userId]))
    .orderBy(sql`${users.role} <> 'ADMIN'`, asc(users.id));
  for (const { id } of accounts) {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id))
      .for(id === userId ? 'update' : 'key share');
  }
}

/** These floors, archived ones too, for whoever removes or restores them (4). */
export async function lockFloors(tx: Transaction, ids: readonly string[]) {
  return tx
    .select()
    .from(floors)
    .where(inArray(floors.id, [...ids]))
    .orderBy(asc(floors.id))
    .for('update');
}

/**
 * The floor a room is to be on, if it is there and not archived. It stays so until `tx` ends (4):
 * the foreign key alone would also accept an archived floor.
 */
export async function keepLiveFloor(tx: Transaction, id: string) {
  const [floor] = await tx
    .select()
    .from(floors)
    .where(and(eq(floors.id, id), isNull(floors.archivedAt)))
    .for('key share');
  return floor;
}
