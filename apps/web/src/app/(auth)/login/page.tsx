import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { AuthCard } from '@/components/auth/AuthCard';
import { LoginForm } from '@/components/auth/LoginForm';
import { homePath } from '@/lib/account-menu';
import { getCurrentUser } from '@/lib/auth';
import { changePasswordHref, safeNext } from '@/lib/safe-next';

export const metadata: Metadata = { title: 'เข้าสู่ระบบ' };

const linkClass = 'font-semibold text-primary underline underline-offset-4';

/**
 * Login of residents and admins (AC-7). There is no sign-up: accounts come from check-in. Someone
 * who is signed in goes straight on, so an old link or bookmark to this page still works.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  // When the API cannot say, the form is still the best answer; sending it shows what is wrong.
  const me = await getCurrentUser().catch(() => null);
  if (me) {
    const page = safeNext(next, '');
    redirect(me.mustChangePassword ? changePasswordHref(page) : page || homePath(me));
  }

  return (
    <AuthCard title="เข้าสู่ระบบ">
      <LoginForm next={safeNext(next, '') || undefined} />
      <p className="mt-4 text-center">
        <Link href="/forgot-password" className={linkClass}>
          ลืมรหัสผ่าน
        </Link>
      </p>
      <div className="mt-5 space-y-1 border-t border-line pt-4 text-sm text-ink-muted">
        <p>บัญชีผู้อาศัยสร้างให้ตอนเข้าพัก — จองหรือนัดดูห้องได้โดยไม่ต้องมีบัญชี</p>
        <p className="flex flex-wrap gap-x-4">
          <Link href="/my/bookings" className={linkClass}>
            การจองของฉัน
          </Link>
          <Link href="/rooms" className={linkClass}>
            ดูห้องว่าง
          </Link>
        </p>
      </div>
    </AuthCard>
  );
}
