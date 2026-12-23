import type { Metadata } from 'next';
import Link from 'next/link';

import { AuthCard } from '@/components/auth/AuthCard';
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';

export const metadata: Metadata = { title: 'ลืมรหัสผ่าน' };

/** Asks for an emailed link to set a new password (AC-33). */
export default function ForgotPasswordPage() {
  return (
    <AuthCard title="ลืมรหัสผ่าน">
      <ForgotPasswordForm />
      <p className="mt-4 text-center">
        <Link href="/login" className="font-semibold text-primary underline underline-offset-4">
          กลับไปหน้าเข้าสู่ระบบ
        </Link>
      </p>
    </AuthCard>
  );
}
