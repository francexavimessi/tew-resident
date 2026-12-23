import { z } from 'zod';

import { emailSchema } from '../email';
import { ROOM_NUMBER_PATTERN } from '../room-numbering';

/** Contract of `/api/auth/*` and `/api/me/*` (plan A4), and the rules their forms check too. */

export const MIN_PASSWORD_LENGTH = 8;
/** Admins need a longer password (R7), wherever one is set. */
export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 200;
export const MAX_NAME_LENGTH = 100;

export const USER_ROLES = ['RESIDENT', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const minPasswordLength = (role: UserRole): number =>
  role === 'ADMIN' ? MIN_ADMIN_PASSWORD_LENGTH : MIN_PASSWORD_LENGTH;

export const passwordTooShortMessage = (length: number): string =>
  `รหัสผ่านต้องมีอย่างน้อย ${length} ตัวอักษร`;

const PASSWORD_REQUIRED = 'กรุณากรอกรหัสผ่าน';
const PASSWORD_TOO_LONG = `รหัสผ่านต้องไม่เกิน ${MAX_PASSWORD_LENGTH} ตัวอักษร`;

/** A password someone already has: no length rule, so the answer says nothing about it. */
const existingPassword = z
  .string({ error: PASSWORD_REQUIRED })
  .min(1, PASSWORD_REQUIRED)
  .max(MAX_PASSWORD_LENGTH, PASSWORD_TOO_LONG);

/** A password someone chooses. The API also asks an ADMIN for MIN_ADMIN_PASSWORD_LENGTH. */
export const newPasswordSchema = z
  .string({ error: PASSWORD_REQUIRED })
  .min(MIN_PASSWORD_LENGTH, passwordTooShortMessage(MIN_PASSWORD_LENGTH))
  .max(MAX_PASSWORD_LENGTH, PASSWORD_TOO_LONG);

const NAME_REQUIRED = 'กรุณากรอกชื่อ';

/** A person's name: one line of text. */
export const fullNameSchema = z
  .string({ error: NAME_REQUIRED })
  .trim()
  .min(1, NAME_REQUIRED)
  .max(MAX_NAME_LENGTH, `ชื่อต้องไม่เกิน ${MAX_NAME_LENGTH} ตัวอักษร`)
  .regex(/^\P{Cc}*$/u, 'ชื่อมีอักขระที่ใช้ไม่ได้');

const INVALID_PHONE = 'กรุณากรอกเบอร์มือถือ 10 หลัก เช่น 0812345678';

/** A phone number as typed; the output has digits only, as `users.phone` holds it. */
export const phoneSchema = z
  .string({ error: INVALID_PHONE })
  .transform((typed) => typed.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^0[0-9]{9}$/, INVALID_PHONE));

/** POST /api/auth/login */
export const loginRequestSchema = z.object({ email: emailSchema, password: existingPassword });

/** POST /api/auth/password-reset/request */
export const passwordResetRequestSchema = z.object({ email: emailSchema });

/** POST /api/auth/password-token. `token` is what follows `#token=` in the emailed link. */
export const usePasswordTokenRequestSchema = z.object({
  token: z.string({ error: 'ลิงก์ไม่ถูกต้อง' }),
  password: newPasswordSchema,
});

/** POST /api/me/password */
export const changePasswordRequestSchema = z
  .object({ currentPassword: existingPassword, newPassword: newPasswordSchema })
  .refine(({ currentPassword, newPassword }) => currentPassword !== newPassword, {
    path: ['newPassword'],
    message: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม',
  });

/** PATCH /api/me/profile. The email is not here: only an admin changes it (G30). */
export const profileUpdateSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    /** Null or empty removes the number. */
    phone: z
      .union([z.literal('').transform(() => null), phoneSchema])
      .nullable()
      .optional(),
  })
  .refine(({ fullName, phone }) => fullName !== undefined || phone !== undefined, {
    message: 'ไม่มีข้อมูลที่จะบันทึก',
  });

/** The signed-in person: GET /api/auth/me, and the answer of every route that signs in or edits. */
export const meSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    role: z.enum(USER_ROLES),
    /** The API refuses everything but me, password and logout until it is changed. */
    mustChangePassword: z.boolean(),
    /** A RESIDENT with an ACTIVE tenancy: may open /resident. */
    isCurrentResident: z.boolean(),
    /** The ACTIVE tenancy, else null. */
    residence: z
      .object({
        roomNumber: z.string().regex(ROOM_NUMBER_PATTERN),
        /** YYYY-MM-DD */
        startDate: z.iso.date(),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type LoginRequest = z.output<typeof loginRequestSchema>;
export type ProfileUpdate = z.output<typeof profileUpdateSchema>;
export type Me = z.output<typeof meSchema>;
