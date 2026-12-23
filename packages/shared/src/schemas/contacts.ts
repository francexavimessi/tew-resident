import { z } from 'zod';

import { reasonSchema } from './booking';
import { bodySchema, choiceSchema, pageQueryShape, pageSchema } from './fields';

/**
 * What admins see and do about a contact (AC-53, T22): the history and blocks in the detail of a
 * booking or visit, and `/api/admin/blocklist`. For the back office only.
 */

const count = z.int().min(0);

/** An account of an admin, by name. */
export const adminRefSchema = z.object({ id: z.uuid(), fullName: z.string() }).strict();

/** Full, not masked. */
export const contactSchema = z
  .object({ name: z.string(), email: z.string(), phone: z.string() })
  .strict();

const contactRecordSchema = z
  .object({
    /** All bookings in every status, this one too. */
    bookings: count,
    cancelledByBooker: count,
    expired: count,
    rejected: count,
    /** Viewings they did not come to. */
    noShows: count,
  })
  .strict();

const activeBlockSchema = z
  .object({
    /** For POST /api/admin/blocklist/:id/unblock. */
    id: z.uuid(),
    reason: z.string(),
    createdAt: z.iso.datetime(),
  })
  .strict();

/** Email and phone apart: someone can use several of one with one of the other. */
export const contactStandingSchema = z
  .object({
    history: z.object({ email: contactRecordSchema, phone: contactRecordSchema }).strict(),
    /** Null: not blocked. Either one keeps the contact from booking. */
    blocks: z
      .object({ email: activeBlockSchema.nullable(), phone: activeBlockSchema.nullable() })
      .strict(),
  })
  .strict();

export const DELIVERY_STATUSES = ['PENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;

/** The latest email to the booker about an item (R14). FAILED: phone the customer instead. */
export const bookerEmailSchema = z
  .object({
    /** The event it tells about, such as BOOKING_APPROVED. */
    type: z.string(),
    /** SKIPPED: not sent on purpose, for example because no mail server is set up. */
    status: z.enum(DELIVERY_STATUSES),
    /** When it got this status. */
    at: z.iso.datetime(),
  })
  .strict();

export const BLOCK_KINDS = ['EMAIL', 'PHONE'] as const;

/** GET /api/admin/blocklist. Without `status` both. */
export const blocklistQuerySchema = z.object({
  ...pageQueryShape,
  status: choiceSchema(['ACTIVE', 'REMOVED'], 'สถานะไม่ถูกต้อง'),
});

/** POST /api/admin/blocklist */
export const newBlockSchema = bodySchema({
  kind: z.enum(BLOCK_KINDS, { error: 'กรุณาเลือกอีเมลหรือเบอร์โทร' }),
  /** As typed; the API checks and normalizes it. */
  value: z.string({ error: 'กรุณากรอกอีเมลหรือเบอร์โทร' }).max(300, 'ยาวเกินไป'),
  reason: reasonSchema,
});

export const blocklistEntrySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(BLOCK_KINDS),
    /** Normalized. */
    value: z.string(),
    reason: z.string(),
    createdAt: z.iso.datetime(),
    createdBy: adminRefSchema,
    /** Null while it is blocked. The other two go with it. */
    removedAt: z.iso.datetime().nullable(),
    removedBy: adminRefSchema.nullable(),
    removeReason: z.string().nullable(),
  })
  .strict();

/** Newest block first. */
export const blocklistPageSchema = pageSchema(blocklistEntrySchema);

export type ContactStanding = z.output<typeof contactStandingSchema>;
export type BookerEmail = z.output<typeof bookerEmailSchema>;
export type BlocklistQuery = z.output<typeof blocklistQuerySchema>;
export type BlocklistItem = z.output<typeof blocklistEntrySchema>;
export type BlocklistPage = z.output<typeof blocklistPageSchema>;
