import {
  type Confirmation,
  REFUSED_OUTCOMES,
  type RefusedOutcome,
} from '@tew-resident/shared/schemas/verification';

import type { Transaction } from '../../db/client';
import { DomainError } from '../../http/errors';

/**
 * What happens once an email is proven (AC-46). Bookings (T21) and visits (T23) each give one
 * handler to `buildApp`; a lookup needs none.
 *
 *   const confirmBooking: VerificationHandler = async (tx, { email, payload, verifiedAt }) => {
 *     const form = storedFormSchema.parse(payload);
 *     const { id } = await createBooking(tx, { ...form, email, emailVerifiedAt: verifiedAt });
 *     return { outcome: 'BOOKING_CREATED', bookingId: id };
 *   };
 *
 * A handler runs in the transaction that uses up the request, so both are saved or neither is, and
 * it runs at most once for a request. The transaction holds the row of the request. After it, lock
 * in this order (plan A3): email → visit slot → room. Nothing that holds one of those may wait for
 * a request. Call no other server: people wait for these locks.
 *
 * How it can end:
 *
 *   returns           done. The request is used up and the person gets a session for the email.
 *   throws a DomainError whose code is in REFUSED_OUTCOMES
 *                     it did not work out, for a reason the person should see. Everything the
 *                     handler wrote is undone, but the email stays proven: the request is used up
 *                     and there is a session, with which they can go on without a new code. Only
 *                     CONTACT_BLOCKED gives no session.
 *   throws anything else
 *                     a fault. Everything is undone, the request too, so the same code or link
 *                     works again. The client gets the error (500 unless it is a DomainError).
 *
 * To add something to a refusal, such as other rooms, do the work in an inner transaction and
 * return `refused(error, details)` from its catch: see there.
 */
export type VerificationHandler = (
  tx: Transaction,
  request: VerifiedRequest,
) => Promise<HandlerResult>;

export interface VerificationHandlers {
  BOOKING?: VerificationHandler;
  VISIT?: VerificationHandler;
}

export interface VerifiedRequest {
  verificationId: string;
  /** Proven and normalized. Use this one, not one in the payload. */
  email: string;
  /** What `createRequest` was given. Personal data: never log it. It is gone after this. */
  payload: Record<string, unknown>;
  /** The request lets go of the file afterwards; a file nothing refers to is deleted (T24). */
  depositSlipFileId: string | null;
  /** When the form was sent, and with it the consent. */
  requestedAt: Date;
  /** Now, by the database. */
  verifiedAt: Date;
}

type RefusalDetails = Pick<Confirmation, 'alternatives'>;

export type Refusal = RefusalDetails & {
  outcome: RefusedOutcome;
  message: string;
  retryAfter?: number;
};

export type HandlerResult =
  | { outcome: 'BOOKING_CREATED'; bookingId: string }
  | { outcome: 'VISIT_CREATED'; visitId: string }
  | Refusal;

const isRefusedOutcome = (code: string): code is RefusedOutcome =>
  (REFUSED_OUTCOMES as readonly string[]).includes(code);

/**
 * The refusal an error stands for. Throws the error again when it is a fault.
 *
 *   try {
 *     return await tx.transaction(async (work) => …createBooking(work, …));
 *   } catch (error) {
 *     return refused(error, { alternatives: await findAlternatives(tx) });
 *   }
 */
export function refused(error: unknown, details: RefusalDetails = {}): Refusal {
  if (!(error instanceof DomainError) || !isRefusedOutcome(error.code)) throw error;
  const { code: outcome, message, retryAfter } = error;
  return { outcome, message, ...(retryAfter === undefined ? {} : { retryAfter }), ...details };
}
