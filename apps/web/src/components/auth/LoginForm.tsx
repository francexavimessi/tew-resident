'use client';

import { loginRequestSchema, meSchema } from '@tew-resident/shared/schemas/auth';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField, PasswordField } from '@/components/ui/field';
import { homePath } from '@/lib/account-menu';
import { apiRequest } from '@/lib/api/client';
import { goTo } from '@/lib/navigate';
import { changePasswordHref, safeNext } from '@/lib/safe-next';
import { rememberSignIn } from '@/lib/session-hint';

/** Email and password. Then `next`, if it is a page of this site, or the person's home page. */
export function LoginForm({ next }: { next?: string | undefined }) {
  const form = useApiForm({
    schema: loginRequestSchema,
    send: async (body) => {
      const me = await apiRequest('POST', '/api/auth/login', { body, schema: meSchema });
      rememberSignIn();
      return goTo(me.mustChangePassword ? changePasswordHref(next) : safeNext(next, homePath(me)));
    },
  });

  return (
    <form {...form.props} className="space-y-4">
      <FormError error={form.error} isLogin />
      <EmailField name="email" label="อีเมล" autoComplete="username" error={form.errors.email} />
      <PasswordField
        name="password"
        label="รหัสผ่าน"
        autoComplete="current-password"
        error={form.errors.password}
      />
      <SubmitButton form={form} sendingLabel="กำลังเข้าสู่ระบบ…">
        เข้าสู่ระบบ
      </SubmitButton>
    </form>
  );
}
