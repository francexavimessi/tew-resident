import { z } from 'zod';

import { phoneSchema } from '../phone';
import { fullNameSchema } from './auth';
import { bodySchema, idSchema, textSchema, wholeNumberSchema } from './fields';

/** Contract of bookings and tenancies (plan A4, T21). The routes of T22 build their bodies on it. */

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
