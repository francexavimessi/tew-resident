'use client';

import { RESET_PASSWORD_MINUTES } from '@tew-resident/shared/booking-rules';
import { passwordResetRequestSchema } from '@tew-resident/shared/schemas/auth';
import { MailCheck } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { EmailField } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { apiRequest } from '@/lib/api/client';

/**
 * Asks for a link to set a new password. The answer is the same for every address, and does not
 * repeat it: nobody learns here who lives in the dorm (R16).
 */
export function ForgotPasswordForm() {
  const [step, setStep] = useState<'ask' | 'sent' | 'again'>('ask');
  const form = useApiForm({
    schema: passwordResetRequestSchema,
    send: async (body) => {
      await apiRequest('POST', '/api/auth/password-reset/request', { body, schema: z.null() });
      setStep('sent');
    },
  });

  if (step === 'sent') {
    return (
      <Notice icon={MailCheck} title="ตรวจอีเมลของคุณ" isResult>
        <p>ถ้าอีเมลนี้มีบัญชีอยู่ เราส่งลิงก์ตั้งรหัสผ่านไปให้แล้ว ลิงก์ใช้ได้ {RESET_PASSWORD_MINUTES} นาที</p>
        <p className="text-sm text-ink-muted">
          ไม่เห็นอีเมล? ดูในโฟลเดอร์สแปมหรือโปรโมชัน และตรวจว่าเป็นอีเมลที่ให้ไว้กับหอพัก
        </p>
        <Button type="button" variant="secondary" onClick={() => setStep('again')}>
          ส่งอีกครั้งหรือใช้อีเมลอื่น
        </Button>
      </Notice>
    );
  }
  return (
    <form {...form.props} className="space-y-4">
      <p className="text-ink">กรอกอีเมลของบัญชี แล้วเราจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปให้</p>
      <FormError error={form.error} />
      <EmailField
        name="email"
        label="อีเมล"
        autoComplete="username"
        autoFocus={step === 'again'}
        error={form.errors.email}
      />
      <SubmitButton form={form} sendingLabel="กำลังส่ง…">
        ส่งลิงก์ตั้งรหัสผ่าน
      </SubmitButton>
    </form>
  );
}
