'use client';

import { type User, userChangesSchema } from '@tew-resident/shared/schemas/users';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField, TextField } from '@/components/ui/field';

import { StepForm } from './StepForm';
import { changeUser } from './user-api';

const { fullName, email, phone } = userChangesSchema.shape;
const schema = z.object({ fullName, email, phone });

export interface EditUserDialogProps {
  user: User;
  isOwn: boolean;
  onSaved: (user: User) => void;
  onBack: () => void;
}

/** Name, email and phone of an account (AC-33). One step of an AdminDialog. */
export function EditUserDialog({ user, isOwn, onSaved, onBack }: EditUserDialogProps) {
  const form = useApiForm({
    schema,
    send: async (values) => onSaved(await changeUser(user, values)),
  });
  return (
    <StepForm form={form} title="แก้ไขบัญชี" submitLabel="บันทึก" onBack={onBack}>
      <TextField
        name="fullName"
        label="ชื่อ-นามสกุล"
        autoComplete="off"
        defaultValue={user.fullName}
        error={form.errors.fullName}
      />
      <EmailField
        name="email"
        label="อีเมล"
        autoComplete="off"
        hint={
          isOwn
            ? 'ใช้เข้าสู่ระบบ ถ้าเปลี่ยน ครั้งหน้าต้องใช้อีเมลใหม่ และอุปกรณ์อื่นของคุณจะออกจากระบบ'
            : 'ใช้เข้าสู่ระบบ ถ้าเปลี่ยน เจ้าของบัญชีจะออกจากระบบทันทีและต้องใช้อีเมลใหม่ กรุณาแจ้งให้ทราบ'
        }
        defaultValue={user.email}
        error={form.errors.email}
      />
      <TextField
        name="phone"
        label="เบอร์โทร"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        hint="เว้นว่างได้"
        defaultValue={user.phone ?? ''}
        error={form.errors.phone}
      />
    </StepForm>
  );
}
