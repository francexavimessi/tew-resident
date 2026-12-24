import { MOVE_IN_WITHIN_YEARS, SLIP_UPLOADS_PER_DAY } from '@tew-resident/shared/booking-rules';
import { normalizeEmail } from '@tew-resident/shared/email';
import { normalizePhone } from '@tew-resident/shared/phone';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { bangkokDay, currentTime } from '../../db/clock';
import type { Database, Queryable, Transaction } from '../../db/client';
import { lockEmail } from '../../db/lock-order';
import { lockRoom } from '../../db/room-lock';
import { ACTIVE_BOOKING_STATUSES, bookings, settings, visitRooms, visits } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { countAttempt, takeRateLimits } from '../../security/rate-limit';
import { hmacHex } from '../../security/tokens';
import { type AuditActor, recordAudit } from '../audit/log';
import { revokeForItem } from '../booker/manage-links';
import { ownBookings } from '../booker/ownership';
import type { Booker } from '../booker/session';
import { assertNoCooldown, assertNotBlocked, isBlocked } from '../contacts/policy';
import type { FilesLogger, FilesService } from '../files/service';
import { recordEvent } from '../notifications/outbox';
import { readRoomState } from '../rooms/room-state';
import {
  activeBookingExists,
  depositSlipRequired,
  invalid,
  requireReason,
  roomNotAvailable,
  toBookingError,
} from './errors';
import { expireHoldsInTheWay } from './expire';
import { assertMovable, lockBooking, moveBooking } from './transition';

/**
 * The life of a booking (spec 3, AC-9 to AC-14), up to check-in (tenancies/service.ts):
 *
 *   PENDING   → APPROVED    approve           while the hold lasts
 *             → REJECTED    reject            with a reason
 *             → CANCELLED   cancelByBooker    while the hold lasts; starts the cooldown (AC-51)
 *             → EXPIRED     expire.ts
 *   APPROVED  → CANCELLED   adminCancel       with a reason
 *             → CHECKED_IN  checkIn
 *
 * Each is one transaction with its audit row and its event, in the lock order of db/lock-order.ts.
 * Emails go out after the commit (T16), so none of them can fail an action.
 */

export interface BookingContact {
  name: string;
  email: string;
  phone: string;
}

interface Wanted {
  roomId: string;
  /** `YYYY-MM-DD` in Asia/Bangkok. */
  moveInDate: string;
}

export type NewBooking =
  /** By the booker, whose email is proven: a verification or an EMAIL session. */
  | (Wanted & {
      source: 'WEB';
      contact: BookingContact;
      consentAt: Date;
      emailVerifiedAt: Date;
      /** A DEPOSIT_SLIP the API has just stored. Never an id a client sent. */
      depositSlipFileId?: string | null;
    })
  /** By an admin for a customer (AC-49). */
  | (Wanted & {
      source: 'ADMIN';
      adminId: string;
      contact: BookingContact;
      /** The admin was told that the contact is blocked, and books all the same. */
      confirmBlocked?: boolean;
      adminNote?: string | null;
    })
  /** "Book now" after a visit, with its contact and consent (AC-56). */
  | (Wanted & {
      source: 'VISIT';
      adminId: string;
      visitId: string;
      confirmBlocked?: boolean;
    });

type FromVisit = Extract<NewBooking, { source: 'VISIT' }>;

/** The columns that say who booked and on what grounds. */
type Origin = Pick<
  typeof bookings.$inferInsert,
  | 'contactName'
  | 'contactPhone'
  | 'consentAt'
  | 'emailVerifiedAt'
  | 'createdByAdminId'
  | 'visitId'
  | 'adminNote'
  | 'depositSlipFileId'
>;

const ADMIN = (userId: string): AuditActor => ({ kind: 'ADMIN', userId });

function normalized({ name, email: typedEmail, phone: typedPhone }: BookingContact) {
  const email = normalizeEmail(typedEmail);
  if (email === null) throw invalid('email', 'อีเมลไม่ถูกต้อง');
  const phone = normalizePhone(typedPhone);
  if (phone === null) throw invalid('phone', 'เบอร์โทรไม่ถูกต้อง');
  return { name, email, phone };
}

async function visitContact(tx: Transaction, visitId: string): Promise<BookingContact> {
  const [visit] = await tx
    .select({ name: visits.contactName, email: visits.contactEmail, phone: visits.contactPhone })
    .from(visits)
    .where(eq(visits.id, visitId));
  return orNotFound(visit);
}

/** Locks the visit; it has to be over, with the room in it. Returns when they consented. */
async function useVisit(tx: Transaction, { visitId, roomId }: FromVisit) {
  const [visit] = await tx
    .select({
      status: visits.status,
      consentAt: visits.consentAt,
      emailVerifiedAt: visits.emailVerifiedAt,
    })
    .from(visits)
    .where(eq(visits.id, visitId))
    .for('update');
  const { status, ...consent } = orNotFound(visit);
  if (status !== 'ATTENDED') {
    throw new DomainError('INVALID_TRANSITION', 'จองจากนัดได้หลังบันทึกว่ามาดูห้องแล้วเท่านั้น');
  }
  const [seen] = await tx
    .select({ roomId: visitRooms.roomId })
    .from(visitRooms)
    .where(and(eq(visitRooms.visitId, visitId), eq(visitRooms.roomId, roomId)));
  if (!seen) throw invalid('roomId', 'ห้องนี้ไม่ได้อยู่ในนัดดูห้อง');
  return consent;
}

async function originOf(
  tx: Transaction,
  booking: NewBooking,
  { name, phone }: BookingContact,
): Promise<Origin> {
  const contact = { contactName: name, contactPhone: phone };
  switch (booking.source) {
    case 'WEB': {
      const { consentAt, emailVerifiedAt, depositSlipFileId } = booking;
      return { ...contact, consentAt, emailVerifiedAt, depositSlipFileId };
    }
    case 'ADMIN':
      return { ...contact, createdByAdminId: booking.adminId, adminNote: booking.adminNote };
    case 'VISIT': {
      const { adminId: createdByAdminId, visitId } = booking;
      return { ...contact, ...(await useVisit(tx, booking)), createdByAdminId, visitId };
    }
  }
}

async function assertNoActiveBooking(tx: Transaction, email: string): Promise<void> {
  const [active] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(sql`lower(${bookings.contactEmail})`, email),
        inArray(bookings.status, [...ACTIVE_BOOKING_STATUSES]),
      ),
    )
    .limit(1);
  if (active) throw activeBookingExists();
}

/** From today to a year ahead, in Bangkok. Throws VALIDATION. */
export async function assertMoveInDate(db: Queryable, moveInDate: string): Promise<void> {
  const end = sql`${currentTime} + make_interval(years => ${MOVE_IN_WITHIN_YEARS})`;
  const { rows } = await db.execute<{ today: string; last: string }>(
    sql`SELECT ${bangkokDay()} AS today, ${bangkokDay(end)} AS last`,
  );
  const { today, last } = orNotFound(rows[0]);
  if (moveInDate < today) {
    throw invalid('moveInDate', 'วันที่จะเข้าพักต้องเป็นวันนี้หรือหลังจากนี้');
  }
  if (moveInDate > last) {
    throw invalid('moveInDate', `วันที่จะเข้าพักต้องไม่เกิน ${MOVE_IN_WITHIN_YEARS} ปีจากวันนี้ (ใช้ปี ค.ศ.)`);
  }
}

/** A blocked contact is refused, unless an admin confirmed it. True if that was needed. */
async function checkBlocklist(
  tx: Transaction,
  booking: NewBooking,
  contact: BookingContact,
): Promise<boolean> {
  if (booking.source === 'WEB') {
    await assertNotBlocked(tx, contact);
    return false;
  }
  const blocked = await isBlocked(tx, contact);
  if (blocked && !booking.confirmBlocked) {
    throw new DomainError('CONTACT_BLOCKED', 'อีเมลหรือเบอร์โทรนี้ถูกบล็อกอยู่ กรุณายืนยันหากต้องการจองให้');
  }
  return blocked;
}

/**
 * Creates a PENDING booking, which holds the room for `settings.hold_hours` from now. The one way
 * in for all three sources, so AC-10 and AC-11 hold for each. If it throws, `tx` has to be rolled
 * back, also to undo the end of old holds; a caller that goes on needs an inner transaction.
 *
 * Throws, in this order: NOT_FOUND (visit), INVALID_TRANSITION (visit not attended), VALIDATION
 * (room not in the visit), CONTACT_BLOCKED, ACTIVE_BOOKING_EXISTS, BOOKING_COOLDOWN (WEB),
 * VALIDATION (a day in the past or over a year ahead), DEPOSIT_SLIP_REQUIRED (WEB),
 * ROOM_NOT_AVAILABLE (also for a room that is archived or gone). What is wrong with the contact
 * comes before what is wrong with the room, since another room would not help.
 */
export async function createBooking(tx: Transaction, booking: NewBooking): Promise<{ id: string }> {
  const { source, roomId, moveInDate } = booking;
  const contact = normalized(
    booking.source === 'VISIT' ? await visitContact(tx, booking.visitId) : booking.contact,
  );
  const { email } = contact;

  await lockEmail(tx, email);
  const origin = await originOf(tx, booking, contact);
  await lockRoom(tx, roomId);
  await expireHoldsInTheWay(tx, { roomId, email });

  const wasBlocked = await checkBlocklist(tx, booking, contact);
  await assertNoActiveBooking(tx, email);
  if (source === 'WEB') await assertNoCooldown(tx, email);
  await assertMoveInDate(tx, moveInDate);
  const [rules] = await tx
    .select({ holdHours: settings.holdHours, requireDepositSlip: settings.requireDepositSlip })
    .from(settings)
    .where(eq(settings.id, 1));
  if (!rules) throw new Error('the settings row (id = 1) is missing');
  if (source === 'WEB' && rules.requireDepositSlip && !origin.depositSlipFileId) {
    throw depositSlipRequired();
  }
  const room = await readRoomState(tx, roomId);
  if (room?.status !== 'AVAILABLE') throw roomNotAvailable(room?.status === 'RESERVED');

  let created: { id: string } | undefined;
  try {
    [created] = await tx
      .insert(bookings)
      .values({
        ...origin,
        source,
        roomId,
        moveInDate,
        contactEmail: email,
        quotedRentSatang: room.rentSatang,
        quotedDepositSatang: room.depositSatang,
        holdExpiresAt: sql`now() + make_interval(hours => ${rules.holdHours})`,
      })
      .returning({ id: bookings.id });
  } catch (error) {
    throw toBookingError(error);
  }
  const { id } = orNotFound(created);

  if (source === 'VISIT') {
    await tx.update(visits).set({ bookingId: id }).where(eq(visits.id, booking.visitId));
  }
  const adminId = source === 'WEB' ? null : booking.adminId;
  await recordAudit(tx, adminId === null ? { kind: 'BOOKER' } : ADMIN(adminId), {
    action: 'BOOKING_CREATED',
    entity: 'booking',
    entityId: id,
    data: { source, roomId, ...(wasBlocked ? { confirmedBlocked: true } : {}) },
  });
  await recordEvent(tx, {
    type: 'BOOKING_CREATED',
    entity: 'booking',
    entityId: id,
    actorUserId: adminId,
  });
  return { id };
}

/**
 * AC-12. While the hold lasts: afterwards the booking has expired, swept or not, which starts no
 * cooldown. Throws NOT_FOUND for a booking that is not theirs, HOLD_EXPIRED or INVALID_TRANSITION.
 * Locks the email as well, so that a booking made at the same moment already sees the cooldown.
 */
export async function cancelByBooker(db: Database, booker: Booker, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockEmail(tx, booker.email);
    const booking = await lockBooking(tx, ownBookings(booker, id));
    await moveBooking(
      tx,
      booking.id,
      { from: 'PENDING', needsHold: true },
      { status: 'CANCELLED', cancelledBy: 'BOOKER', cancelledAt: sql`now()` },
    );
    await revokeForItem(tx, { bookingId: id });
    await recordAudit(
      tx,
      { kind: 'BOOKER' },
      { action: 'BOOKING_CANCELLED', entity: 'booking', entityId: id },
    );
    await recordEvent(tx, { type: 'BOOKING_CANCELLED_BY_BOOKER', entity: 'booking', entityId: id });
  });
}

export interface SlipDeps {
  db: Database;
  files: Pick<FilesService, 'upload' | 'deleteFile'>;
  log: FilesLogger;
}

/** For a slip nothing refers to. If it fails, housekeeping (T24) deletes the file later. */
export async function discardSlip({ files, log }: SlipDeps, fileId: string): Promise<void> {
  try {
    await files.deleteFile(fileId);
  } catch (error) {
    log.warn({ err: error, fileId }, 'deposit slip not deleted');
  }
}

/**
 * Attaches or replaces the slip of a PENDING booking whose hold lasts (AC-12). The picture is
 * processed before anything is locked, at most SLIP_UPLOADS_PER_DAY times for one booking, since
 * this form has no captcha. The slip it replaces is deleted after the commit, and the
 * new one if the booking could not be changed, so a slip that a booking refers to is never deleted.
 *
 * Throws NOT_FOUND, HOLD_EXPIRED, INVALID_TRANSITION, RATE_LIMITED, or what `upload` throws (400,
 * 413, 415, 503).
 */
export async function attachDepositSlip(
  deps: SlipDeps & { hmacKey: string },
  booker: Booker,
  id: string,
  data: Buffer,
): Promise<void> {
  const { db, files } = deps;
  const attachable = { from: 'PENDING', needsHold: true } as const;
  await assertMovable(db, ownBookings(booker, id), attachable);
  const limit = {
    // The kind only names the window: with this key it is not counted with requests.
    kind: 'BOOKING_REQUEST',
    key: hmacHex(deps.hmacKey, 'rate:slip', id),
    max: SLIP_UPLOADS_PER_DAY,
    windowMinutes: 24 * 60,
  } as const;
  const file = await countAttempt(
    db,
    () => db.transaction((tx) => takeRateLimits(tx, [limit])),
    () => files.upload({ kind: 'DEPOSIT_SLIP', data }),
  );
  let before: string | null;
  try {
    before = await db.transaction(async (tx) => {
      const { depositSlipFileId } = await lockBooking(tx, ownBookings(booker, id));
      await moveBooking(tx, id, attachable, { depositSlipFileId: file.id });
      const about = { entity: 'booking', entityId: id } as const;
      await recordAudit(
        tx,
        { kind: 'BOOKER' },
        {
          action: 'DEPOSIT_SLIP_ATTACHED',
          ...about,
          data: { replaced: depositSlipFileId !== null },
        },
      );
      await recordEvent(tx, { type: 'DEPOSIT_SLIP_UPLOADED', ...about });
      return depositSlipFileId;
    });
  } catch (error) {
    await discardSlip(deps, file.id);
    throw error;
  }
  if (before !== null) await discardSlip(deps, before);
}

/** AC-13. Throws NOT_FOUND, HOLD_EXPIRED or INVALID_TRANSITION. */
export async function approve(db: Database, adminId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockBooking(tx, eq(bookings.id, id));
    await moveBooking(
      tx,
      id,
      { from: 'PENDING', needsHold: true },
      { status: 'APPROVED', decidedBy: adminId, decidedAt: sql`now()` },
    );
    const about = { entity: 'booking', entityId: id } as const;
    await recordAudit(tx, ADMIN(adminId), { action: 'BOOKING_APPROVED', ...about });
    await recordEvent(tx, { type: 'BOOKING_APPROVED', ...about, actorUserId: adminId });
  });
}

/** AC-13. Throws VALIDATION without a reason, NOT_FOUND or INVALID_TRANSITION. */
export async function reject(
  db: Database,
  adminId: string,
  id: string,
  typedReason: string,
): Promise<void> {
  const rejectReason = requireReason(typedReason);
  await db.transaction(async (tx) => {
    await lockBooking(tx, eq(bookings.id, id));
    await moveBooking(
      tx,
      id,
      { from: 'PENDING' },
      { status: 'REJECTED', rejectReason, decidedBy: adminId, decidedAt: sql`now()` },
    );
    await revokeForItem(tx, { bookingId: id });
    const about = { entity: 'booking', entityId: id } as const;
    await recordAudit(tx, ADMIN(adminId), { action: 'BOOKING_REJECTED', ...about });
    await recordEvent(tx, { type: 'BOOKING_REJECTED', ...about, actorUserId: adminId });
  });
}

/**
 * Cancels an APPROVED booking, also when the booker does not show up (AC-13). A PENDING one is
 * rejected instead. Throws VALIDATION without a reason, NOT_FOUND or INVALID_TRANSITION.
 */
export async function adminCancel(
  db: Database,
  adminId: string,
  id: string,
  typedReason: string,
): Promise<void> {
  const cancelReason = requireReason(typedReason);
  await db.transaction(async (tx) => {
    await lockBooking(tx, eq(bookings.id, id));
    await moveBooking(
      tx,
      id,
      { from: 'APPROVED' },
      { status: 'CANCELLED', cancelReason, cancelledBy: 'ADMIN', cancelledAt: sql`now()` },
    );
    await revokeForItem(tx, { bookingId: id });
    const about = { entity: 'booking', entityId: id } as const;
    await recordAudit(tx, ADMIN(adminId), { action: 'BOOKING_CANCELLED', ...about });
    await recordEvent(tx, { type: 'BOOKING_CANCELLED_BY_ADMIN', ...about, actorUserId: adminId });
  });
}
