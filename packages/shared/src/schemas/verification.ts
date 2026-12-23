import { z } from 'zod';

import { VERIFICATION_CODE_LENGTH } from '../booking-rules';
import { emailSchema } from '../email';
import { bodySchema } from './fields';
import { publicRoomCardSchema } from './public';
import { MAX_NEXT_SLOTS, visitSlotSchema } from './visit-slots';

/**
 * Contract of email verification, `/api/public/booker-lookup`, manage links and the booker session
 * (plan A4, T20). Bookings (T22) and visits (T23) start with their own request and then share it.
 */

/** The `action` of the Turnstile widget on each form. The API refuses a token of another form. */
export const TURNSTILE_ACTIONS = { BOOKING: 'booking', VISIT: 'visit', LOOKUP: 'lookup' } as const;
export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];

/** Cloudflare's own limit. */
const MAX_TURNSTILE_TOKEN = 2048;

/** A missing or malformed token becomes '', which is refused with CAPTCHA_FAILED. */
export const turnstileTokenSchema = z.string().max(MAX_TURNSTILE_TOKEN).catch('');

/** POST /api/public/booker-lookup */
export const bookerLookupRequestSchema = bodySchema({
  email: emailSchema,
  turnstileToken: turnstileTokenSchema,
});

/** The 202 of every request that leads to a verification email, and of resend. */
export const verificationRequestedSchema = z
  .object({
    verificationId: z.uuid(),
    maskedEmail: z.string(),
    /** When a new code can be requested. */
    resendAvailableAt: z.iso.datetime(),
  })
  .strict();

const INVALID_CODE = `กรุณากรอกรหัส ${VERIFICATION_CODE_LENGTH} หลัก`;

/** POST /api/public/verifications/:id/confirm. Pasted spaces and dashes are ignored. */
export const confirmCodeRequestSchema = bodySchema({
  code: z
    .string({ error: INVALID_CODE })
    .transform((typed) => typed.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(new RegExp(`^[0-9]{${VERIFICATION_CODE_LENGTH}}$`), INVALID_CODE)),
});

/** What follows `#token=` or `#m=` in an emailed link. */
export const linkTokenRequestSchema = bodySchema({ token: z.string({ error: 'ลิงก์ไม่ถูกต้อง' }) });

/** The email is proven, but nothing was created. */
export const REFUSED_OUTCOMES = [
  'ROOM_NOT_AVAILABLE',
  'ACTIVE_BOOKING_EXISTS',
  'BOOKING_COOLDOWN',
  'ACTIVE_VISIT_EXISTS',
  /** Full, or no longer offered. */
  'SLOT_FULL',
  'DEPOSIT_SLIP_REQUIRED',
  /** What was asked for is no longer possible, such as a move-in date that has passed. */
  'VALIDATION',
  'CONTACT_BLOCKED',
] as const;

export const MAX_ALTERNATIVE_ROOMS = 6;

/**
 * 200 of confirm and confirm-link: the email is proven and the request is used up. All outcomes
 * but CONTACT_BLOCKED also open a booker session for the email.
 */
export const confirmationSchema = z
  .object({
    /** EMAIL_VERIFIED: a lookup. */
    outcome: z.enum(['EMAIL_VERIFIED', 'BOOKING_CREATED', 'VISIT_CREATED', ...REFUSED_OUTCOMES]),
    bookingId: z.uuid().optional(),
    visitId: z.uuid().optional(),
    /** For people, in Thai. With every refused outcome. */
    message: z.string().optional(),
    /** Seconds, with BOOKING_COOLDOWN. */
    retryAfter: z.int().min(1).optional(),
    /** Rooms to book instead, with ROOM_NOT_AVAILABLE. */
    alternatives: z.array(publicRoomCardSchema).max(MAX_ALTERNATIVE_ROOMS).optional(),
    /** Free slots to choose instead, with SLOT_FULL, by time. Empty: there are none. */
    nextSlots: z.array(visitSlotSchema).max(MAX_NEXT_SLOTS).optional(),
  })
  .strict();

/**
 * GET /api/public/verifications/:id/status, for the page that waits while the link is opened
 * elsewhere. Whoever typed the email sees it, and that need not be its owner. So it never says why
 * a contact was refused (NOT_COMPLETED: the page where it was confirmed explains it), and a lookup
 * stays PENDING for good.
 */
export const verificationStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('PENDING') }).strict(),
  z
    .object({
      status: z.literal('VERIFIED'),
      outcome: z.enum([
        'BOOKING_CREATED',
        'VISIT_CREATED',
        'ROOM_NOT_AVAILABLE',
        'SLOT_FULL',
        'NOT_COMPLETED',
      ]),
    })
    .strict(),
]);

/** GET /api/booker/session, and the answer of POST /api/public/manage-links/exchange. */
export const bookerSessionSchema = z
  .object({
    maskedEmail: z.string(),
    /** EMAIL: every booking and visit of the email. ITEM: the one of the manage link. */
    scope: z.enum(['EMAIL', 'ITEM']),
  })
  .strict();

export type VerificationRequested = z.output<typeof verificationRequestedSchema>;
export type RefusedOutcome = (typeof REFUSED_OUTCOMES)[number];
export type Confirmation = z.output<typeof confirmationSchema>;
export type VerificationStatus = z.output<typeof verificationStatusSchema>;
export type BookerSessionInfo = z.output<typeof bookerSessionSchema>;
