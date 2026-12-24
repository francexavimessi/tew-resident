import Link from 'next/link';
import { connection } from 'next/server';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';

/**
 * Any URL that matches no page: a Thai 404 with the ways back. connection(): a page made at build
 * time has no nonce, and the browser would not run its scripts (lib/security-policy.ts).
 */
export default async function NotFound() {
  await connection();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-16">
      <h1 className="mb-4 text-center text-2xl font-semibold text-ink">ไม่พบหน้านี้</h1>
      <EmptyState
        title="ลิงก์อาจผิดหรือหน้านี้ถูกย้ายไปแล้ว"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/rooms" className={buttonVariants({ variant: 'primary' })}>
              ดูห้องว่าง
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
