import { z } from 'zod';

import { adminRefSchema } from './contacts';
import { choiceSchema, pageQueryShape, pageSchema } from './fields';

/** Answers of `/api/admin/tenancies*` (AC-16, T22). Check-out is `checkOutRequestSchema`. */

export const TENANCY_STATUSES = ['ACTIVE', 'ENDED'] as const;

/** GET /api/admin/tenancies */
export const tenanciesQuerySchema = z.object({
  ...pageQueryShape,
  status: choiceSchema(TENANCY_STATUSES, 'สถานะสัญญาไม่ถูกต้อง'),
});

const tenancyShape = {
  id: z.uuid(),
  status: z.enum(TENANCY_STATUSES),
  roomNumber: z.string(),
  /** The account as it is now. */
  resident: z
    .object({
      id: z.uuid(),
      fullName: z.string(),
      email: z.string(),
      phone: z.string().nullable(),
    })
    .strict(),
  /** YYYY-MM-DD */
  startDate: z.iso.date(),
  /** With ENDED only. */
  endDate: z.iso.date().nullable(),
  monthlyRentSatang: z.int().min(0),
  depositSatang: z.int().min(0),
};

export const tenancyItemSchema = z.object(tenancyShape).strict();
/** The latest start first. */
export const tenanciesPageSchema = pageSchema(tenancyItemSchema);

/** GET /api/admin/tenancies/:id, and the answer of check-out. */
export const tenancyDetailSchema = z
  .object({
    ...tenancyShape,
    startWaterReading: z.int().min(0),
    startElectricReading: z.int().min(0),
    /** The booking that was checked in, if there was one. */
    bookingId: z.uuid().nullable(),
    endedBy: adminRefSchema.nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();

export type TenanciesQuery = z.output<typeof tenanciesQuerySchema>;
export type TenancyItem = z.output<typeof tenancyItemSchema>;
export type TenanciesPage = z.output<typeof tenanciesPageSchema>;
export type TenancyDetail = z.output<typeof tenancyDetailSchema>;
