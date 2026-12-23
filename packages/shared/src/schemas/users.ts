import { z } from 'zod';

import { emailSchema } from '../email';
import { phoneSchema } from '../phone';
import { fullNameSchema, newPasswordSchema, USER_ROLES } from './auth';
import {
  bodySchema,
  changesSchema,
  clearable,
  lineSchema,
  pageQueryShape,
  pageSchema,
  switchSchema,
} from './fields';

/** Contract of `/api/admin/users*` (AC-33, T19). */

/** GET: `q` finds part of a name, email or phone number. */
export const usersQuerySchema = z.object({
  ...pageQueryShape,
  q: clearable(lineSchema(100)).optional(),
  role: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(USER_ROLES, { error: 'ประเภทบัญชีไม่ถูกต้อง' }).optional(),
  ),
});

/** POST: a new ADMIN. The API asks for at least MIN_ADMIN_PASSWORD_LENGTH characters. */
export const newAdminSchema = bodySchema({
  email: emailSchema,
  fullName: fullNameSchema,
  password: newPasswordSchema,
});

/** PATCH. `isActive: false` closes the account, `true` opens it again. */
export const userChangesSchema = changesSchema({
  email: emailSchema,
  fullName: fullNameSchema,
  phone: clearable(phoneSchema),
  isActive: switchSchema,
});

export const userSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    role: z.enum(USER_ROLES),
    isActive: z.boolean(),
    /** False until the person has used the link to set the first password. */
    hasPassword: z.boolean(),
    mustChangePassword: z.boolean(),
    /** The room of the ACTIVE tenancy. An account with one cannot be closed. */
    roomNumber: z.string().nullable(),
  })
  .strict();

export const usersPageSchema = pageSchema(userSchema);

/** POST /api/admin/users/:id/reset-password. The only time this password can be seen. */
export const temporaryPasswordSchema = z.object({ temporaryPassword: z.string() }).strict();

export type UsersQuery = z.output<typeof usersQuerySchema>;
export type NewAdminRequest = z.output<typeof newAdminSchema>;
export type UserChanges = z.output<typeof userChangesSchema>;
export type User = z.output<typeof userSchema>;
export type UsersPage = z.output<typeof usersPageSchema>;
