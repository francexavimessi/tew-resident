import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'เปิดหน้านี้ไม่ได้' };

/**
 * 403, from the guards of lib/auth.ts: signed in, but the page is for somebody else, for example a
 * former resident at /resident. Next sends it along with every page, so it has no script.
 */
export default function Forbidden() {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-16">
      <h1 className="mb-4 text-center text-2xl font-semibold text-ink">บัญชีของคุณเปิดหน้านี้ไม่ได้</h1>
      <EmptyState
        title="หน้านี้เปิดได้เฉพาะผู้ที่ได้รับสิทธิ์"
        description="เช่น หน้าสำหรับผู้พักอาศัยปัจจุบัน ถ้าคิดว่าคุณควรเปิดได้ กรุณาติดต่อหอพัก"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link
              href="/my/account"
              prefetch={false}
              className={buttonVariants({ variant: 'primary' })}
            >
              บัญชีของฉัน
            </Link>
            <Link href="/" className={buttonVariants({ variant: 'secondary' })}>
              หน้าแรก
            </Link>
          </div>
        }
      />
    </main>
  );
}
