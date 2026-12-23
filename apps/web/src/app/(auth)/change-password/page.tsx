import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth/AuthCard';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { homePath } from '@/lib/account-menu';
import { requireSession } from '@/lib/auth';
import { nextAfterPassword } from '@/lib/safe-next';

export const metadata: Metadata = { title: 'เปลี่ยนรหัสผ่าน' };

/** By choice from /my/account, or forced after an admin has reset the password (AC-33). */
export default async function ChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const me = await requireSession();
  const next = nextAfterPassword((await searchParams).next);

  return (
    <AuthCard title="เปลี่ยนรหัสผ่าน">
      {me.mustChangePassword ? (
        <p className="mb-4 text-ink">รหัสผ่านที่คุณใช้อยู่เป็นรหัสชั่วคราว กรุณาตั้งรหัสผ่านของคุณเองก่อนใช้งานต่อ</p>
      ) : null}
      <ChangePasswordForm
        email={me.email}
        role={me.role}
        leaveFor={next || (me.mustChangePassword ? homePath(me) : null)}
      />
    </AuthCard>
  );
}
