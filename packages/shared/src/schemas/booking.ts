import { z } from 'zod';

import { emailSchema } from '../email';
import { phoneSchema } from '../phone';
import { ROOM_NUMBER_PATTERN } from '../room-numbering';
import { fullNameSchema } from './auth';
import {
  bodySchema,
  clearable,
  idSchema,
  switchSchema,
  textSchema,
  wholeNumberSchema,
} from './fields';
import { turnstileTokenSchema } from './verification';

/**
 * What people send about bookings and tenancies (plan A4, T21, T22). The answers are in booker.ts,
 * admin-bookings.ts and tenancies.ts.
 */

export const BOOKING_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
  'CHECKED_IN',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
/** WEB: by the booker. ADMIN: for a customer. VISIT: "book now" after a viewing. */
export const BOOKING_SOURCES = ['WEB', 'ADMIN', 'VISIT'] as const;
/** Who cancelled a booking or a visit. */
export const ACTOR_KINDS = ['BOOKER', 'ADMIN', 'SYSTEM'] as const;

const INVALID_DATE = 'กรุณาเลือกวันที่ให้ถูกต้อง';

/** A calendar day, `YYYY-MM-DD`, in Asia/Bangkok. Whether it is too early or late, the API decides. */
export const daySchema = z.iso.date({ error: INVALID_DATE });

/** What a booker types besides the email, which is proven or typed separately. */
export const bookingDetailsShape = {
  moveInDate: daySchema,
  contactName: fullNameSchema,
  contactPhone: phoneSchema,
};

/**
 * The `payload` of a BOOKING verification: the form as it waits for the email to be proven. The
 * email, the slip and the time of consent are columns of the request itself.
 */
export const storedBookingSchema = z.object({ roomId: idSchema, ...bookingDetailsShape });

const INVALID_ROOM = 'เลขห้องไม่ถูกต้อง';
export const roomNumberSchema = z
  .string({ error: INVALID_ROOM })
  .trim()
  .regex(ROOM_NUMBER_PATTERN, INVALID_ROOM);

const bookerFormShape = {
  roomNumber: roomNumberSchema,
  ...bookingDetailsShape,
  /** The ticked box about personal data (AC-48). The text `true`: these forms are multipart. */
  consent: z.literal('true', { error: 'กรุณายินยอมให้หอพักใช้ข้อมูลเพื่อดำเนินการจอง' }),
};

/** Text fields of POST /api/public/booking-requests. The deposit slip goes in `file`. */
export const bookingRequestSchema = bodySchema({
  ...bookerFormShape,
  contactEmail: emailSchema,
  turnstileToken: turnstileTokenSchema,
});

/** Text fields of POST /api/booker/bookings. The email is the proven one of the session. */
export const directBookingSchema = bodySchema(bookerFormShape);

/** Text fields of POST /api/booker/bookings/:id/deposit-slip: none, only `file`. */
export const slipFieldsSchema = bodySchema({});

const MAX_ADMIN_NOTE_LENGTH = 1000;

/** POST /api/admin/bookings: for a customer, whose email is not verified (AC-49). */
export const adminBookingSchema = bodySchema({
  roomNumber: roomNumberSchema,
  ...bookingDetailsShape,
  contactEmail: emailSchema,
  /** For admins only. */
  adminNote: clearable(textSchema(MAX_ADMIN_NOTE_LENGTH)).optional(),
  /** Send true after CONTACT_BLOCKED, once the admin has confirmed. */
  confirmBlocked: switchSchema.optional(),
});

export const MAX_REASON_LENGTH = 500;
/** Why an admin rejects or cancels. The booker reads it in the email. */
export const reasonSchema = textSchema(MAX_REASON_LENGTH);

/** POST /api/admin/bookings/:id/reject and /cancel */
export const reasonRequestSchema = bodySchema({ reason: reasonSchema });

export const MAX_METER_READING = 9_999_999;
const meterSchema = wholeNumberSchema(0, MAX_METER_READING);

/** POST /api/admin/bookings/:id/check-in */
export const checkInRequestSchema = bodySchema({
  startDate: daySchema,
  startWaterReading: meterSchema,
  startElectricReading: meterSchema,
});

/** What the room is after its resident has left. */
export const ROOM_AFTER_CHECK_OUT = ['AVAILABLE', 'MAINTENANCE'] as const;

/** POST /api/admin/tenancies/:id/check-out */
export const checkOutRequestSchema = bodySchema({
  endDate: daySchema,
  roomStatus: z.enum(ROOM_AFTER_CHECK_OUT, { error: 'กรุณาเลือกสถานะห้องหลังย้ายออก' }),
});

export type StoredBooking = z.input<typeof storedBookingSchema>;
export type CheckInRequest = z.output<typeof checkInRequestSchema>;
export type CheckOutRequest = z.output<typeof checkOutRequestSchema>;
export type BookingRequestForm = z.output<typeof bookingRequestSchema>;
export type DirectBookingForm = z.output<typeof directBookingSchema>;
export type AdminBookingRequest = z.output<typeof adminBookingSchema>;
