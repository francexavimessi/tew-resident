import type {
  Confirmation,
  VerificationRequested,
} from '@tew-resident/shared/schemas/verification';
import { TURNSTILE_ACTIONS } from '@tew-resident/shared/schemas/verification';
import type { DirectVisitForm, VisitRequestForm } from '@tew-resident/shared/schemas/visits';

import type { CaptchaVerifier } from '../../captcha/verifier';
import type { Database, Queryable } from '../../db/client';
import { countAttempt, createRateKeys, takeRateLimits } from '../../security/rate-limit';
import type { Booker } from '../booker/session';
import { findRoomsByNumber } from '../rooms/room-state';
import { requestLimits } from '../verification/limits';
import type { VerificationService } from '../verification/service';
import { refuseVisit, visitPayload } from './confirm';
import { roomsNotAvailable } from './errors';
import { assertSlotOpen, readSchedule } from './schedule.service';
import { createVisit } from './service';

/**
 * What happens to the form of a visitor (AC-50, AC-55), cheapest refusal first: the form, the
 * captcha for those without a session, the rooms and the slot, the limits, and then the request or
 * the visit. Rooms and slots are public, so a refusal over them costs no attempt; nothing before
 * the visit itself depends on whose email it is (R16).
 */
export interface VisitIntakeDeps {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
  captcha: CaptchaVerifier;
  verification: VerificationService;
}

/** The ids of the rooms, all AVAILABLE now (G26). Throws ROOM_NOT_AVAILABLE naming the others. */
async function chooseRooms(db: Queryable, numbers: readonly string[]): Promise<string[]> {
  const found = await findRoomsByNumber(db, numbers);
  const free = found.filter(({ status }) => status === 'AVAILABLE');
  const isFree = (number: string) =>
    free.some((room) => room.number.toLowerCase() === number.toLowerCase());
  const missing = numbers.filter((number) => !isFree(number));
  if (missing.length > 0) throw roomsNotAvailable(missing);
  return free.map(({ id }) => id);
}

/**
 * A request, which waits for the email to be confirmed. Throws CAPTCHA_FAILED, CAPTCHA_UNAVAILABLE,
 * ROOM_NOT_AVAILABLE, SLOT_FULL or RATE_LIMITED.
 */
export async function requestVisit(
  { db, captcha, verification }: VisitIntakeDeps,
  form: VisitRequestForm,
  ip: string,
): Promise<VerificationRequested> {
  const { slotStartsAt, contactName, contactPhone, contactEmail: email, note } = form;
  await captcha.verify(form.turnstileToken, ip, TURNSTILE_ACTIONS.VISIT);
  const roomIds = await chooseRooms(db, form.roomNumbers);
  await assertSlotOpen(db, slotStartsAt);
  const payload = visitPayload({ slotStartsAt, roomIds, contactName, contactPhone, note });
  return verification.createRequest({ purpose: 'VISIT', email, ip, payload });
}

/**
 * A visit at once for an EMAIL session, whose email is proven already: consent is given now, and
 * the email was proven when the session was opened. So someone who got SLOT_FULL after a code
 * chooses again without a new one. What stands in the way is returned as an outcome, exactly as
 * after a code. Throws RATE_LIMITED.
 */
export async function visitDirectly(
  { db, hmacKey }: VisitIntakeDeps,
  { email, openedAt }: Booker,
  form: DirectVisitForm,
  ip: string,
): Promise<Confirmation> {
  const { slotStartsAt, contactName, contactPhone, note } = form;
  try {
    const roomIds = await chooseRooms(db, form.roomNumbers);
    await assertSlotOpen(db, slotStartsAt);
    const keys = createRateKeys(hmacKey);
    const { id: visitId } = await countAttempt(
      db,
      () =>
        db.transaction(async (tx) =>
          takeRateLimits(tx, await requestLimits(tx, keys, { purpose: 'VISIT', email, ip })),
        ),
      () =>
        db.transaction(async (tx) =>
          createVisit(tx, {
            slotStartsAt: new Date(slotStartsAt),
            roomIds,
            contact: { name: contactName, email, phone: contactPhone },
            note,
            consentAt: (await readSchedule(tx)).now,
            emailVerifiedAt: openedAt,
          }),
        ),
    );
    return { outcome: 'VISIT_CREATED', visitId };
  } catch (error) {
    // The transaction is rolled back by now, so slots and rooms are read as they are without it.
    return refuseVisit(db, error, slotStartsAt);
  }
}
