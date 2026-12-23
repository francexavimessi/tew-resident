import { type StoredVisit, storedVisitSchema } from '@tew-resident/shared/schemas/visits';

import type { Queryable } from '../../db/client';
import { DomainError } from '../../http/errors';
import { findAlternatives } from '../bookings/alternatives';
import { type Refusal, refused, type VerificationHandler } from '../verification/handlers';
import { nextFreeSlots } from './schedule.service';
import { createVisit } from './service';

/** The `payload` of a VISIT request. */
export const visitPayload = (form: StoredVisit): Record<string, unknown> =>
  storedVisitSchema.parse(form);

/**
 * Why there is no visit, with what can be chosen instead: other slots or other rooms. Call it once
 * the failed work is rolled back. Throws the error again when it is a fault.
 */
export async function refuseVisit(
  db: Queryable,
  error: unknown,
  slotStartsAt: string,
): Promise<Refusal> {
  switch (error instanceof DomainError ? error.code : undefined) {
    case 'SLOT_FULL':
      return refused(error, { nextSlots: await nextFreeSlots(db, slotStartsAt) });
    case 'ROOM_NOT_AVAILABLE':
      return refused(error, { alternatives: await findAlternatives(db, null) });
    default:
      return refused(error);
  }
}

/** The email is proven: makes the visit, or says why not (AC-54, AC-55). */
export const confirmVisitRequest: VerificationHandler = async (tx, request) => {
  const { slotStartsAt, roomIds, contactName, contactPhone, note } = storedVisitSchema.parse(
    request.payload,
  );
  try {
    // Of its own, so that what a refused visit wrote is gone before the slots are read.
    const { id } = await tx.transaction((work) =>
      createVisit(work, {
        slotStartsAt: new Date(slotStartsAt),
        roomIds,
        contact: { name: contactName, email: request.email, phone: contactPhone },
        note,
        consentAt: request.requestedAt,
        emailVerifiedAt: request.verifiedAt,
      }),
    );
    return { outcome: 'VISIT_CREATED', visitId: id };
  } catch (error) {
    return refuseVisit(tx, error, slotStartsAt);
  }
};
