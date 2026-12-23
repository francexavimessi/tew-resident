import type { Metadata } from 'next';
import Link from 'next/link';

import { LogoutButton } from '@/components/auth/LogoutButton';
import { ProfileForm } from '@/components/auth/ProfileForm';
import { buttonVariants } from '@/components/ui/button';
import { requireAuth } from '@/lib/auth';

export const metadata: Metadata = { title: 'บัญชีของฉัน' };

/** Name and phone, the email to sign in with, the password and logging out. */
export default async function AccountPage() {
  const me = await requireAuth();
  return (
    <div className="mx-auto w-full max-w-xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">บัญชีของฉัน</h1>

      <section aria-labelledby="profile-heading" className="rounded-2xl bg-surface p-5">
        <h2 id="profile-heading" className="mb-4 text-lg font-semibold text-ink">
          ข้อมูลส่วนตัว
        </h2>
        <ProfileForm fullName={me.fullName} phone={me.phone} />
      </section>

      <section aria-labelledby="login-heading" className="rounded-2xl bg-surface p-5">
        <h2 id="login-heading" className="text-lg font-semibold text-ink">
          การเข้าสู่ระบบ
        </h2>
        <dl className="mt-3">
          <dt className="text-sm font-semibold text-ink">อีเมล</dt>
          <dd className="break-all text-ink">{me.email}</dd>
        </dl>
        <p className="mt-1 text-sm text-ink-muted">
          ใช้เข้าสู่ระบบและรับข่าวจากหอพัก หากต้องการเปลี่ยนอีเมล กรุณาแจ้งหอพัก
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/change-password"
            prefetch={false}
            className={buttonVariants({ variant: 'secondary' })}
          >
            เปลี่ยนรหัสผ่าน
          </Link>
          <LogoutButton />
        </div>
      </section>
    </div>
  );
}
