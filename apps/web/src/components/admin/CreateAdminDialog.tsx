'use client';

import { minPasswordLength, passwordTooShortMessage } from '@tew-resident/shared/schemas/auth';
import { newAdminSchema, type User, userSchema } from '@tew-resident/shared/schemas/users';
import { z } from 'zod';

import { NewPasswordFields, PASSWORDS_DIFFER } from '@/components/auth/new-password';
import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField, TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { sendOnce } from '@/lib/api/send-once';

import { StepForm } from './StepForm';
import { findUser } from './user-api';

const { fullName, email, password } = newAdminSchema.shape;
const length = minPasswordLength('ADMIN');
const schema = z
  .object({
    fullName,
    email,
    // First: the schema of the API asks for less, whoever it is for.
    password: z.string().min(length, passwordTooShortMessage(length)).pipe(password),
    confirmPassword: z.string(),
  })
  .refine((typed) => typed.password === typed.confirmPassword, {
    path: ['confirmPassword'],
    message: PASSWORDS_DIFFER,
    // Also when another field is wrong, so that all is said at once.
    when: ({ value }) => typeof (value as { password?: unknown }).password === 'string',
  });

/** A new admin account (AC-33). The content of an AdminDialog. */
export function CreateAdminDialog({ onCreated }: { onCreated: (user: User) => void }) {
  const form = useApiForm({
    schema,
    send: async ({ confirmPassword: _, ...body }) =>
      onCreated(
        await sendOnce(
          () => apiRequest('POST', '/api/admin/users', { body, schema: userSchema }),
          () =>
            findUser(
              (user) =>
                user.role === 'ADMIN' &&
                user.email.toLowerCase() === body.email &&
                user.fullName === body.fullName,
              body.email,
            ),
        ),
      ),
  });
  return (
    <StepForm form={form} title="เพิ่มผู้ดูแล" submitLabel="สร้างบัญชีผู้ดูแล">
      <TipBox title="ผู้ดูแลทำได้ทุกอย่างในหลังบ้าน">
        <p>รวมถึงดูข้อมูลลูกค้าและเปลี่ยนบัญชีรับโอน สร้างให้เฉพาะคนที่ไว้ใจ บัญชีของผู้อาศัยระบบสร้างให้ตอนเช็กอิน</p>
      </TipBox>
      <TextField
        name="fullName"
        label="ชื่อ-นามสกุล"
        autoComplete="off"
        error={form.errors.fullName}
      />
      <EmailField
        name="email"
        label="อีเมล"
        autoComplete="off"
        hint="ใช้เข้าสู่ระบบ"
        error={form.errors.email}
      />
      <NewPasswordFields name="password" role="ADMIN" errors={form.errors} />
      <p className="text-sm text-ink">ส่งรหัสผ่านให้ผู้ดูแลใหม่เอง และขอให้เปลี่ยนรหัสผ่านหลังเข้าสู่ระบบครั้งแรก</p>
    </StepForm>
  );
}
