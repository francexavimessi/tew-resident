import type { BookingRequestForm, DirectBookingForm } from '@tew-resident/shared/schemas/booking';
import type {
  Confirmation,
  VerificationRequested,
} from '@tew-resident/shared/schemas/verification';
import { TURNSTILE_ACTIONS } from '@tew-resident/shared/schemas/verification';
import { eq, sql } from 'drizzle-orm';

import type { CaptchaVerifier } from '../../captcha/verifier';
import type { Database } from '../../db/client';
import { bookings, settings } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { countAttempt, createRateKeys, takeRateLimits } from '../../security/rate-limit';
import { checkUpload } from '../../storage/uploads';
import type { Booker } from '../booker/session';
import { findRoomByNumber } from '../rooms/room-state';
import { refused } from '../verification/handlers';
import { requestLimits } from '../verification/limits';
import type { VerificationService } from '../verification/service';
import { findAlternatives } from './alternatives';
import { bookingPayload } from './confirm';
import { depositSlipRequired, roomNotAvailable } from './errors';
import { assertMoveInDate, createBooking, discardSlip, type SlipDeps } from './service';

/**
 * What happens to the form of a booker (AC-8, AC-9). Processing a picture takes seconds of CPU, so
 * it comes after everything that can refuse the form, cheapest first:
 *
 *   1. the form, the day and the size and type of the slip. Nothing is stored or counted
 *   2. the captcha, for those without a session, so a bot gets no further
 *   3. the room and whether a slip is required: both are public, so a refusal costs no attempt
 *   4. the limits, counted before the picture
 *   5. the slip is processed and stored
 *   6. the request or the booking. If that fails, the slip is deleted again
 *
 * An attempt that is refused after step 4 stays counted; a fault or a busy server does not count.
 * Until step 6 nothing depends on whose email it is (R16).
 */
export interface IntakeDeps extends SlipDeps {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
  captcha: CaptchaVerifier;
  verification: VerificationService;
}

/** An empty file is what a browser sends when none was chosen. */
const chosen = (file: Buffer | null) => (file === null || file.length === 0 ? null : file);

async function checkForm(db: Database, moveInDate: string, slip: Buffer | null): Promise<void> {
  if (slip) await checkUpload({ kind: 'DEPOSIT_SLIP', data: slip });
  await assertMoveInDate(db, moveInDate);
}

async function checkSlipRule(db: Database, slip: Buffer | null): Promise<void> {
  if (slip) return;
  const [rules] = await db
    .select({ isRequired: settings.requireDepositSlip })
    .from(settings)
    .where(eq(settings.id, 1));
  if (orNotFound(rules).isRequired) throw depositSlipRequired();
}

/** Stores the slip, if any, for `use`, and deletes it again when that fails. */
async function withSlip<T>(
  deps: IntakeDeps,
  slip: Buffer | null,
  use: (fileId: string | null) => Promise<T>,
): Promise<T> {
  const file = slip ? await deps.files.upload({ kind: 'DEPOSIT_SLIP', data: slip }) : null;
  try {
    return await use(file?.id ?? null);
  } catch (error) {
    if (file) await discardSlip(deps, file.id);
    throw error;
  }
}

/**
 * A booking request, which waits for the email to be confirmed. Throws VALIDATION,
 * UNSUPPORTED_FILE_TYPE, FILE_TOO_LARGE, CAPTCHA_FAILED, CAPTCHA_UNAVAILABLE, ROOM_NOT_AVAILABLE
 * (an unknown number too), DEPOSIT_SLIP_REQUIRED, RATE_LIMITED or SERVER_BUSY.
 */
export async function requestBooking(
  deps: IntakeDeps,
  form: BookingRequestForm,
  file: Buffer | null,
  ip: string,
): Promise<VerificationRequested> {
  const { db, captcha, verification } = deps;
  const { roomNumber, moveInDate, contactName, contactPhone, contactEmail: email } = form;
  const slip = chosen(file);
  await checkForm(db, moveInDate, slip);
  await captcha.verify(form.turnstileToken, ip, TURNSTILE_ACTIONS.BOOKING);
  const room = await findRoomByNumber(db, roomNumber);
  if (room?.status !== 'AVAILABLE') throw roomNotAvailable(room?.status === 'RESERVED');
  await checkSlipRule(db, slip);

  const payload = bookingPayload({ roomId: room.id, moveInDate, contactName, contactPhone });
  const requester = { purpose: 'BOOKING', email, ip } as const;
  return countAttempt(
    db,
    () => verification.countRequest(requester),
    () =>
      withSlip(deps, slip, (depositSlipFileId) =>
        verification.createRequest({ ...requester, payload, depositSlipFileId, isCounted: true }),
      ),
  );
}

/** Refusals about the form itself, which are errors with a field wherever they are found. */
const isAboutForm = (error: unknown) =>
  error instanceof DomainError &&
  (error.code === 'VALIDATION' || error.code === 'DEPOSIT_SLIP_REQUIRED');

/**
 * Books at once for an EMAIL session, whose email is proven already (AC-8): consent is given now,
 * and the email was proven when the session was opened. Whatever keeps this email or this room from
 * booking is returned as an outcome, exactly as after a code (confirm.ts). What is wrong with the
 * form is thrown, as are RATE_LIMITED and SERVER_BUSY.
 */
export async function bookDirectly(
  deps: IntakeDeps,
  { email, openedAt }: Booker,
  form: DirectBookingForm,
  file: Buffer | null,
  ip: string,
): Promise<Confirmation> {
  const { db, hmacKey } = deps;
  const { roomNumber, moveInDate, contactName, contactPhone } = form;
  const slip = chosen(file);
  await checkForm(db, moveInDate, slip);

  const room = await findRoomByNumber(db, roomNumber);
  try {
    if (room?.status !== 'AVAILABLE') throw roomNotAvailable(room?.status === 'RESERVED');
    await checkSlipRule(db, slip);
    const keys = createRateKeys(hmacKey);
    const { id: bookingId } = await countAttempt(
      db,
      () =>
        db.transaction(async (tx) =>
          takeRateLimits(tx, await requestLimits(tx, keys, { purpose: 'BOOKING', email, ip })),
        ),
      () =>
        withSlip(deps, slip, (depositSlipFileId) =>
          db.transaction(async (tx) => {
            const [clock] = await tx
              .select({ now: sql`now()`.mapWith(bookings.createdAt) })
              .from(settings)
              .where(eq(settings.id, 1));
            return createBooking(tx, {
              source: 'WEB',
              roomId: room.id,
              moveInDate,
              contact: { name: contactName, email, phone: contactPhone },
              consentAt: orNotFound(clock).now,
              emailVerifiedAt: openedAt,
              depositSlipFileId,
            });
          }),
        ),
    );
    return { outcome: 'BOOKING_CREATED', bookingId };
  } catch (error) {
    if (isAboutForm(error)) throw error;
    // The transaction is rolled back by now, so the rooms are read as they are without it.
    const isTaken = error instanceof DomainError && error.code === 'ROOM_NOT_AVAILABLE';
    return refused(
      error,
      isTaken ? { alternatives: await findAlternatives(db, room?.id ?? null) } : {},
    );
  }
}
