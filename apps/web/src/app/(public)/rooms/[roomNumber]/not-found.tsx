import Link from 'next/link';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';

/** /rooms/[roomNumber] for a room that does not exist or was archived: a Thai 404. */
export default function RoomNotFound() {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12">
      <h1 className="mb-4 text-center text-2xl font-semibold text-ink">ไม่พบห้องนี้</h1>
      <EmptyState
        title="เลขห้องอาจไม่ถูกต้อง หรือห้องนี้ไม่ได้เปิดให้เช่าแล้ว"
        action={
          <Link href="/rooms" className={buttonVariants({ variant: 'primary' })}>
            ดูห้องว่างทั้งหมด
          </Link>
        }
      />
    </div>
  );
}
