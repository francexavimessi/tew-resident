import { z } from 'zod';

import { ACTOR_KINDS, BOOKING_STATUSES } from './booking';

/**
 * What bookers see of their own bookings and visits (AC-12, T22). Contact details are masked, since
 * a manage link can be passed on (R15). Nothing of the back office is here: no note, no admin, no
 * history or block.
 */

const maskedContactSchema = z
  .object({
    /** `สม*** ใจ***` */
    name: z.string(),
    /** `so***@example.com` */
    email: z.string(),
    /** `08x-xxx-5678` */
    phone: z.string(),
  })
  .strict();

const itemShape = {
  id: z.uuid(),
  contact: maskedContactSchema,
  createdAt: z.iso.datetime(),
  /** With CANCELLED only. */
  cancelledBy: z.enum(ACTOR_KINDS).nullable(),
  /** Why the dorm rejected or cancelled it, as in the email. */
  reason: z.string().nullable(),
};

/** Can be cancelled, and given a deposit slip, while PENDING. */
export const bookerBookingSchema = z
  .object({
    ...itemShape,
    roomNumber: z.string(),
    /** EXPIRED from the moment the hold ends. */
    status: z.enum(BOOKING_STATUSES),
    /** YYYY-MM-DD */
    moveInDate: z.iso.date(),
    /** As agreed when booking. */
    rentSatang: z.int().min(0),
    depositSatang: z.int().min(0),
    /** With PENDING only. */
    holdExpiresAt: z.iso.datetime().nullable(),
    /** `/api/files/<id>`, or null without a slip. */
    depositSlipUrl: z.string().nullable(),
  })
  .strict();

export const VISIT_STATUSES = [
  'REQUESTED',
  'CONFIRMED',
  'ATTENDED',
  'NO_SHOW',
  'CANCELLED',
] as const;

export const bookerVisitSchema = z
  .object({
    ...itemShape,
    status: z.enum(VISIT_STATUSES),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    roomNumbers: z.array(z.string()),
  })
  .strict();

/** GET /api/booker/items, newest first. With a session of a manage link: that one item. */
export const bookerItemsSchema = z
  .object({ bookings: z.array(bookerBookingSchema), visits: z.array(bookerVisitSchema) })
  .strict();

export type BookerBooking = z.output<typeof bookerBookingSchema>;
export type BookerVisit = z.output<typeof bookerVisitSchema>;
export type BookerItems = z.output<typeof bookerItemsSchema>;
