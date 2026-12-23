'use client';

import { meSchema, usePasswordTokenRequestSchema } from '@tew-resident/shared/schemas/auth';
import { Link2Off, MailOpen } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { homePath } from '@/lib/account-menu';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { goTo } from '@/lib/navigate';
import { rememberSignIn } from '@/lib/session-hint';
import { useFragmentToken } from '@/lib/use-fragment-token';

import { NewPasswordFields, PASSWORDS_DIFFER } from './new-password';

const schema = z
  .object({
    password: usePasswordTokenRequestSchema.shape.password,
    confirmPassword: z.string(),
  })
  .refine(({ password, confirmPassword }) => password === confirmPassword, {
    path: ['confirmPassword'],
    message: PASSWORDS_DIFFER,
  });

const newLink = (
  <Link href="/forgot-password" className={buttonVariants({ variant: 'primary' })}>
    ขอลิงก์ใหม่
  </Link>
);

/**
 * Sets a password with the link of an email, `#token=…`, and signs in: /set-password after
 * check-in and /reset-password. After a reload the token is gone (useFragmentToken), and the form
 * asks to open the link again.
 */
export function SetPasswordForm() {
  const token = useFragmentToken('token');
  if (token === null) {
    return (
      <Notice icon={MailOpen} title="เปิดลิงก์จากอีเมลอีกครั้ง">
        <p>กดลิงก์ตั้งรหัสผ่านในอีเมลที่ได้รับ ถ้าลิงก์ใช้ไม่ได้แล้ว ขอลิงก์ใหม่ได้ที่นี่</p>
        {newLink}
      </Notice>
    );
  }
  // Keyed: another link opened in this tab starts afresh. Undefined: the server's HTML.
  return <PasswordTokenForm key={token ?? ''} token={token ?? ''} />;
}

function PasswordTokenForm({ token }: { token: string }) {
  const [isUnusable, setUnusable] = useState(false);
  const form = useApiForm({
    schema,
    send: async ({ password }) => {
      try {
        const me = await apiRequest('POST', '/api/auth/password-token', {
          body: { token, password },
          schema: meSchema,
        });
        rememberSignIn();
        return goTo(homePath(me));
      } catch (error) {
        // Unknown, or expired or used: the way on is the same.
        if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) throw error;
        setUnusable(true);
      }
    },
  });

  if (isUnusable) {
    return (
      <Notice icon={Link2Off} title="ลิงก์หมดอายุหรือถูกใช้แล้ว" isResult>
        <p>ลิงก์แต่ละฉบับใช้ได้ครั้งเดียวและมีเวลาจำกัด ขอลิงก์ใหม่ด้วยอีเมลที่ให้ไว้กับหอพัก</p>
        {newLink}
      </Notice>
    );
  }
  return (
    <form {...form.props} className="space-y-4">
      <FormError error={form.error} />
      <NewPasswordFields name="password" errors={form.errors} />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        บันทึกรหัสผ่าน
      </SubmitButton>
    </form>
  );
}
