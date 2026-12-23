import { inArray, type SQL, sql } from 'drizzle-orm';

import { currentTime } from '../../db/clock';
import type { Transaction } from '../../db/client';
import { auditLogs, bookings, manageTokens, outboxEvents } from '../../db/schema';
import { OUTBOX_CHANNEL } from '../notifications/outbox';

/**
 * PENDING → EXPIRED for holds that are over (AC-14), in one statement: the bookings, their audit
 * rows, events and manage links. It takes no room lock, since the bookings can be of any room.
 * Instead it locks the booking rows, and Postgres checks the condition again on a row that someone
 * else has just changed. So a booking is ended once, and never after it was approved or cancelled.
 *
 * Rows are locked in order of their id: two bookings that end holds in each other's rooms take
 * turns instead of waiting for each other (db/lock-order.ts).
 */
async function expire(tx: Transaction, which: SQL, locking: SQL): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH stale AS (
      SELECT ${bookings.id} FROM ${bookings}
      WHERE ${bookings.status} = 'PENDING' AND ${bookings.holdExpiresAt} <= ${currentTime}
        AND ${which}
      ORDER BY ${bookings.id}
      ${locking}
    ), expired AS (
      UPDATE ${bookings} SET status = 'EXPIRED', expired_at = ${currentTime}, updated_at = now()
      FROM stale WHERE ${bookings.id} = stale.id
      RETURNING ${bookings.id}, ${bookings.roomId}
    ), audited AS (
      INSERT INTO ${auditLogs} (actor_kind, action, entity, entity_id, data)
      SELECT 'SYSTEM', 'BOOKING_EXPIRED', 'booking', id, jsonb_build_object('roomId', room_id)
      FROM expired
    ), recorded AS (
      INSERT INTO ${outboxEvents} (type, entity, entity_id)
      SELECT 'BOOKING_EXPIRED', 'booking', id FROM expired
    ), revoked AS (
      UPDATE ${manageTokens} SET revoked_at = now(), updated_at = now()
      FROM expired WHERE booking_id = expired.id AND revoked_at IS NULL
    )
    SELECT id, pg_notify(${OUTBOX_CHANNEL}, '') FROM expired`);
  return rows.map(({ id }) => id);
}

/**
 * The sweep (T24): every hold that is over. A row that is locked is being decided, or ended by
 * another worker; if it is still due afterwards, the next sweep finds it.
 *
 * @returns the ids of the bookings that are now EXPIRED.
 */
export const expireStaleHolds = (tx: Transaction): Promise<string[]> =>
  expire(tx, sql`true`, sql`FOR UPDATE SKIP LOCKED`);

/**
 * Before something new takes a room: ends the hold of the room, and of the email wherever it is, if
 * they are over. The unique indexes count them until then. Waits for whoever is deciding them.
 * Lock the email and the room first. All of it is undone if `tx` fails.
 */
export const expireHoldsInTheWay = (
  tx: Transaction,
  { roomId, email }: { roomId: string; email?: string },
): Promise<string[]> =>
  expire(
    tx,
    email === undefined
      ? sql`${bookings.roomId} = ${roomId}`
      : sql`(${bookings.roomId} = ${roomId} OR lower(${bookings.contactEmail}) = ${email})`,
    sql`FOR UPDATE`,
  );

/** The same for rooms that are to be removed. Lock the rooms first. */
export const expireHoldsOfRooms = (
  tx: Transaction,
  roomIds: readonly string[],
): Promise<string[]> => expire(tx, sql`${inArray(bookings.roomId, [...roomIds])}`, sql`FOR UPDATE`);
