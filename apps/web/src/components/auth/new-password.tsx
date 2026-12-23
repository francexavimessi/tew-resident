'use client';

import { minPasswordLength, type UserRole } from '@tew-resident/shared/schemas/auth';

import type { FieldErrors } from '@/components/forms/use-api-form';
import { PasswordField } from '@/components/ui/field';

export const PASSWORDS_DIFFER = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';

/** A new password, typed twice. The second is `confirmPassword`; it is never sent. */
export function NewPasswordFields({
  name,
  role = 'RESIDENT',
  errors,
}: {
  name: 'password' | 'newPassword';
  role?: UserRole | undefined;
  errors: FieldErrors;
}) {
  return (
    <>
      <PasswordField
        name={name}
        label="รหัสผ่านใหม่"
        autoComplete="new-password"
        hint={`อย่างน้อย ${minPasswordLength(role)} ตัวอักษร`}
        error={errors[name]}
      />
      <PasswordField
        name="confirmPassword"
        label="รหัสผ่านใหม่อีกครั้ง"
        autoComplete="new-password"
        error={errors.confirmPassword}
      />
    </>
  );
}
