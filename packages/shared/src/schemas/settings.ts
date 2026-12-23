import { z } from 'zod';

import { emailSchema } from '../email';
import {
  bodySchema,
  changesSchema,
  clearable,
  httpsUrlSchema,
  lineSchema,
  parseHttpsUrl,
  switchSchema,
  textSchema,
  wholeNumberSchema,
} from './fields';
import { mediaRefSchema } from './public';

/** Contract of `/api/admin/settings*` (plan A3/A4, T19). Money is in satang. */

export const MAX_HOLD_HOURS = 168;
export const MAX_BOOKING_REQUESTS_PER_DAY = 20;
/** 28: every month has that day. */
export const MAX_BILL_DAY = 28;
/** 100 baht per unit. */
export const MAX_RATE_SATANG = 10_000;

const DORM_PHONE = 'กรุณากรอกเบอร์โทร 9–10 หลัก เช่น 021234567 หรือ 0812345678';
const LINE = 'กรุณากรอก LINE ID เช่น @mydorm หรือลิงก์ https://';
const ACCOUNT_NUMBER = 'เลขบัญชีใช้ได้เฉพาะตัวเลขและขีด 6–20 ตัว';
const PROMPTPAY = 'พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลขประจำตัว 13 หลัก หรือ e-Wallet 15 หลัก';

const withoutSeparators = (typed: string) => typed.replace(/[\s-]/g, '');

/** The dorm's own phone, a landline too; the output has digits only. */
const dormPhoneSchema = z
  .string({ error: DORM_PHONE })
  .transform(withoutSeparators)
  .pipe(z.string().regex(/^0[0-9]{8,9}$/, DORM_PHONE));

/** A LINE ID, or an https link to use in its place. */
const lineIdSchema = z.string({ error: LINE }).transform((typed, context) => {
  const id = typed.trim();
  if (/^@?[A-Za-z0-9._-]{1,50}$/.test(id)) return id;
  const url = parseHttpsUrl(id);
  if (url !== null) return url;
  context.addIssue({ code: 'custom', message: LINE });
  return z.NEVER;
});

const accountNumberSchema = z
  .string({ error: ACCOUNT_NUMBER })
  .trim()
  .regex(/^[0-9-]{6,20}$/, ACCOUNT_NUMBER)
  .refine((typed) => withoutSeparators(typed).length >= 6, ACCOUNT_NUMBER);

const promptpaySchema = z
  .string({ error: PROMPTPAY })
  .transform(withoutSeparators)
  .pipe(z.string().regex(/^(0[0-9]{9}|[0-9]{13}|[0-9]{15})$/, PROMPTPAY));

/** Degrees, rounded to the six decimals the database keeps (about 10 cm). */
function degreesSchema(max: number) {
  const message = `ต้องเป็นตัวเลขระหว่าง -${max} ถึง ${max}`;
  return z
    .number({ error: message })
    .min(-max, message)
    .max(max, message)
    .transform((value) => Number(value.toFixed(6)));
}

/**
 * PUT /api/admin/settings: only the fields that are sent change. A form should send what the admin
 * changed and nothing else, so two admins who save different fields do not undo each other.
 */
export const settingsChangesSchema = changesSchema({
  // Dorm profile (AC-31)
  dormName: lineSchema(100),
  tagline: clearable(lineSchema(200)),
  description: clearable(textSchema(5000)),
  addressLine: clearable(lineSchema(200)),
  subdistrict: clearable(lineSchema(100)),
  district: clearable(lineSchema(100)),
  province: clearable(lineSchema(100)),
  postalCode: clearable(
    z
      .string()
      .trim()
      .regex(/^[0-9]{5}$/, 'รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก'),
  ),
  mapUrl: clearable(httpsUrlSchema),
  /** Set or cleared together with `geoLng`. */
  geoLat: clearable(degreesSchema(90)),
  geoLng: clearable(degreesSchema(180)),
  contactPhone: clearable(dormPhoneSchema),
  lineId: clearable(lineIdSchema),
  contactEmail: clearable(emailSchema),
  // Booking and anti-spam (AC-51, AC-52)
  holdHours: wholeNumberSchema(1, MAX_HOLD_HOURS, 'ชั่วโมง'),
  depositInstructions: clearable(textSchema(2000)),
  requireDepositSlip: switchSchema,
  bookingRequestsPerDay: wholeNumberSchema(1, MAX_BOOKING_REQUESTS_PER_DAY, 'ครั้ง'),
  // Bills
  waterRateSatang: wholeNumberSchema(0, MAX_RATE_SATANG, 'สตางค์'),
  electricRateSatang: wholeNumberSchema(0, MAX_RATE_SATANG, 'สตางค์'),
  billIssueDay: wholeNumberSchema(1, MAX_BILL_DAY),
  billDueDay: wholeNumberSchema(1, MAX_BILL_DAY),
  // Notifications (AC-32)
  adminNotifyEmail: clearable(emailSchema),
  // Payment details (AC-44)
  paymentAccountName: clearable(lineSchema(100)),
  paymentBankName: clearable(lineSchema(100)),
  paymentAccountNumber: clearable(accountNumberSchema),
  promptpayId: clearable(promptpaySchema),
});

const nullableText = z.string().nullable();
const wholeNumber = z.int().min(0);

/** The answer of every settings route: everything as it is saved now. */
export const settingsSchema = z
  .object({
    dormName: z.string(),
    tagline: nullableText,
    description: nullableText,
    addressLine: nullableText,
    subdistrict: nullableText,
    district: nullableText,
    province: nullableText,
    postalCode: nullableText,
    mapUrl: nullableText,
    geoLat: z.number().nullable(),
    geoLng: z.number().nullable(),
    contactPhone: nullableText,
    lineId: nullableText,
    contactEmail: nullableText,
    holdHours: wholeNumber,
    depositInstructions: nullableText,
    requireDepositSlip: z.boolean(),
    bookingRequestsPerDay: wholeNumber,
    waterRateSatang: wholeNumber,
    electricRateSatang: wholeNumber,
    billIssueDay: wholeNumber,
    billDueDay: wholeNumber,
    adminNotifyEmail: nullableText,
    paymentAccountName: nullableText,
    paymentBankName: nullableText,
    paymentAccountNumber: nullableText,
    promptpayId: nullableText,
    /** `/api/files/<id>`; changed with PUT and DELETE …/payment-qr. */
    paymentQrUrl: nullableText,
    logo: mediaRefSchema.nullable(),
    /** In the order the site shows them. */
    heroImages: z.array(
      z.object({ id: z.uuid(), src: mediaRefSchema.shape.src, altText: z.string() }).strict(),
    ),
    mail: z
      .object({
        /** False without SMTP_URL: no email is sent at all. */
        isConfigured: z.boolean(),
        /** Emails that were given up in the last 24 hours. */
        failedLast24Hours: wholeNumber,
      })
      .strict(),
  })
  .strict();

const altTextSchema = lineSchema(200);
/** The text fields of POST /api/admin/settings/hero-images, next to `file`. */
export const heroImageFieldsSchema = bodySchema({ altText: altTextSchema });
/** PATCH /api/admin/settings/hero-images/:id */
export const heroImageChangesSchema = changesSchema({ altText: altTextSchema });

/** POST /api/admin/settings/test-email: 200 whether or not the email went out. */
export const testEmailResultSchema = z
  .object({
    sent: z.boolean(),
    /** Where it was sent: the admin email of the settings. */
    to: z.string(),
    /** Why it failed, in Thai. */
    message: nullableText,
    /** What the mail server answered, such as `SMTP EAUTH 535 (AUTH PLAIN)`; no credentials. */
    detail: nullableText,
  })
  .strict();

export type SettingsChanges = z.output<typeof settingsChangesSchema>;
export type Settings = z.output<typeof settingsSchema>;
export type HeroImageChanges = z.output<typeof heroImageChangesSchema>;
export type TestEmailResult = z.output<typeof testEmailResultSchema>;
