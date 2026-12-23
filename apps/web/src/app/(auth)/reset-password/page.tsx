import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth/AuthCard';
import { SetPasswordForm } from '@/components/auth/SetPasswordForm';

export const metadata: Metadata = { title: 'ตั้งรหัสผ่านใหม่' };

/** Where the email of /forgot-password leads (AC-33). */
export default function ResetPasswordPage() {
  return (
    <AuthCard title="ตั้งรหัสผ่านใหม่">
      <SetPasswordForm />
    </AuthCard>
  );
}
