import { type StoredBooking, storedBookingSchema } from '@tew-resident/shared/schemas/booking';

import { DomainError } from '../../http/errors';
import { refused, type VerificationHandler } from '../verification/handlers';
import { findAlternatives } from './alternatives';
import { createBooking } from './service';

/** The `payload` of a BOOKING request. Its slip goes in `depositSlipFileId`. */
export const bookingPayload = (form: StoredBooking): Record<string, unknown> =>
  storedBookingSchema.parse(form);

/** The email is proven: books the room, or says why not and what else is free (AC-9). */
export const confirmBooking: VerificationHandler = async (tx, request) => {
  const { roomId, moveInDate, contactName, contactPhone } = storedBookingSchema.parse(
    request.payload,
  );
  try {
    // Of its own, so that what a refused booking wrote is gone before the other rooms are read.
    const { id } = await tx.transaction((work) =>
      createBooking(work, {
        source: 'WEB',
        roomId,
        moveInDate,
        contact: { name: contactName, email: request.email, phone: contactPhone },
        consentAt: request.requestedAt,
        emailVerifiedAt: request.verifiedAt,
        depositSlipFileId: request.depositSlipFileId,
      }),
    );
    return { outcome: 'BOOKING_CREATED', bookingId: id };
  } catch (error) {
    const isTaken = error instanceof DomainError && error.code === 'ROOM_NOT_AVAILABLE';
    return refused(error, isTaken ? { alternatives: await findAlternatives(tx, roomId) } : {});
  }
};
