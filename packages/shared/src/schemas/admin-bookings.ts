import { z } from 'zod';

import { ACTOR_KINDS, BOOKING_SOURCES, BOOKING_STATUSES } from './booking';
import {
  adminRefSchema,
  bookerEmailSchema,
  contactSchema,
  contactStandingSchema,
} from './contacts';
import { choiceSchema, pageQueryShape, pageSchema } from './fields';

/** Answers of `/api/admin/bookings*` (T22). The requests are in booking.ts. */

/** GET /api/admin/bookings */
export const bookingsQuerySchema = z.object({
  ...pageQueryShape,
  status: choiceSchema(BOOKING_STATUSES, 'สถานะการจองไม่ถูกต้อง'),
  source: choiceSchema(BOOKING_SOURCES, 'แหล่งที่มาไม่ถูกต้อง'),
});

const instant = z.iso.datetime().nullable();

const adminBookingShape = {
  id: z.uuid(),
  roomNumber: z.string(),
  /** EXPIRED from the moment the hold ends, also before the sweep has recorded it. */
  status: z.enum(BOOKING_STATUSES),
  source: z.enum(BOOKING_SOURCES),
  /** YYYY-MM-DD */
  moveInDate: z.iso.date(),
  contact: contactSchema,
  /** As agreed when booking. */
  rentSatang: z.int().min(0),
  depositSatang: z.int().min(0),
  /** With PENDING only. */
  holdExpiresAt: instant,
  hasDepositSlip: z.boolean(),
  createdAt: z.iso.datetime(),
};

export const adminBookingItemSchema = z.object(adminBookingShape).strict();
/** Newest first. */
export const adminBookingsPageSchema = pageSchema(adminBookingItemSchema);

/** GET /api/admin/bookings/:id, and the answer of POST and of approve, reject and cancel. */
export const adminBookingDetailSchema = z
  .object({
    ...adminBookingShape,
    roomTypeName: z.string(),
    depositSlip: z
      .object({
        /** `/api/files/<id>` */
        url: z.string(),
        /** Otherwise it is a picture. */
        isPdf: z.boolean(),
      })
      .strict()
      .nullable(),
    /** Null for bookings an admin made. */
    consentAt: instant,
    emailVerifiedAt: instant,
    adminNote: z.string().nullable(),
    /** The admin who made it, with source ADMIN or VISIT. */
    createdBy: adminRefSchema.nullable(),
    /** Who approved or rejected it, and when. */
    decidedBy: adminRefSchema.nullable(),
    decidedAt: instant,
    rejectReason: z.string().nullable(),
    cancelReason: z.string().nullable(),
    cancelledBy: z.enum(ACTOR_KINDS).nullable(),
    cancelledAt: instant,
    expiredAt: instant,
    checkedInAt: instant,
    /** The viewing it was made from. */
    visitId: z.uuid().nullable(),
    /** After check-in. */
    tenancyId: z.uuid().nullable(),
    standing: contactStandingSchema,
    /** Null: there was nothing to tell the booker yet. */
    bookerEmail: bookerEmailSchema.nullable(),
  })
  .strict();

/** POST /api/admin/bookings/:id/check-in */
export const checkedInSchema = z
  .object({
    tenancyId: z.uuid(),
    userId: z.uuid(),
    /**
     * Not CREATED: this email had an account, which now belongs to this resident. Tell the admin, in
     * case the email was mistyped. REOPENED: that account was closed.
     */
    account: z.enum(['CREATED', 'EXISTING', 'REOPENED']),
  })
  .strict();

export type BookingsQuery = z.output<typeof bookingsQuerySchema>;
export type AdminBookingItem = z.output<typeof adminBookingItemSchema>;
export type AdminBookingsPage = z.output<typeof adminBookingsPageSchema>;
export type AdminBookingDetail = z.output<typeof adminBookingDetailSchema>;
export type CheckedInResult = z.output<typeof checkedInSchema>;
