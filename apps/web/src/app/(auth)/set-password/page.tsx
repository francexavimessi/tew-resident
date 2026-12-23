import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth/AuthCard';
import { SetPasswordForm } from '@/components/auth/SetPasswordForm';

export const metadata: Metadata = { title: 'ตั้งรหัสผ่าน' };

/** Where the email after check-in leads: the first password of a resident (AC-15). */
export default function SetPasswordPage() {
  return (
    <AuthCard title="ตั้งรหัสผ่าน">
      <SetPasswordForm />
    </AuthCard>
  );
}
