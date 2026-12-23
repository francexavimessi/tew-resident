'use client';

import {
  changePasswordRequestSchema,
  meSchema,
  minPasswordLength,
  passwordTooShortMessage,
  type UserRole,
} from '@tew-resident/shared/schemas/auth';
import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { buttonVariants } from '@/components/ui/button';
import { PasswordField } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiRequest } from '@/lib/api/client';
import { goTo } from '@/lib/navigate';

import { NewPasswordFields, PASSWORDS_DIFFER } from './new-password';

const schemaFor = (role: UserRole) =>
  changePasswordRequestSchema
    .safeExtend({ confirmPassword: z.string() })
    .refine(({ newPassword }) => newPassword.length >= minPasswordLength(role), {
      path: ['newPassword'],
      message: passwordTooShortMessage(minPasswordLength(role)),
    })
    .refine(({ newPassword, confirmPassword }) => newPassword === confirmPassword, {
      path: ['confirmPassword'],
      message: PASSWORDS_DIFFER,
    });

export interface ChangePasswordFormProps {
  /** For password managers, so they update the right entry. */
  email: string;
  role: UserRole;
  /** The page to open afterwards; null stays here and says that it worked. */
  leaveFor: string | null;
}

/** Changes the password of the signed-in person. Their other devices are signed out. */
export function ChangePasswordForm({ email, role, leaveFor }: ChangePasswordFormProps) {
  const [isDone, setDone] = useState(false);
  const [schema] = useState(() => schemaFor(role));
  const form = useApiForm({
    schema,
    send: async ({ currentPassword, newPassword }) => {
      await apiRequest('POST', '/api/me/password', {
        body: { currentPassword, newPassword },
        schema: meSchema,
      });
      if (leaveFor !== null) return goTo(leaveFor);
      setDone(true);
    },
  });

  if (isDone) {
    return (
      <Notice icon={CircleCheck} title="เปลี่ยนรหัสผ่านแล้ว" isResult>
        <p>คุณยังเข้าสู่ระบบในเครื่องนี้ ส่วนเครื่องอื่นต้องเข้าสู่ระบบใหม่ด้วยรหัสผ่านใหม่</p>
        <Link href="/my/account" className={buttonVariants({ variant: 'primary' })}>
          กลับไปที่บัญชีของฉัน
        </Link>
      </Notice>
    );
  }
  return (
    <form {...form.props} className="space-y-4">
      <FormError error={form.error} />
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <PasswordField
        name="currentPassword"
        label="รหัสผ่านปัจจุบัน"
        autoComplete="current-password"
        error={form.errors.currentPassword}
      />
      <NewPasswordFields name="newPassword" role={role} errors={form.errors} />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        เปลี่ยนรหัสผ่าน
      </SubmitButton>
    </form>
  );
}
