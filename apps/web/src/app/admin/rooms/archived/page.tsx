import { archivedSchema } from '@tew-resident/shared/schemas/rooms';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArchivedList } from '@/components/admin/ArchivedList';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ที่เก็บห้อง' };

/** Rooms and floors that were removed but have a history (AC-39). */
export default async function ArchivedRoomsPage() {
  await requirePageRole(['ADMIN']);
  const items = await apiGet('/api/admin/rooms/archived', archivedSchema, { session: 'account' });
  return (
    <div className="max-w-3xl">
      <Link
        href="/admin/rooms"
        prefetch={false}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
      >
        กลับไปหน้าห้อง
      </Link>
      <h1 className="text-2xl font-semibold text-ink">ที่เก็บห้อง</h1>
      <p className="mt-1 mb-5 text-sm text-ink-muted">
        ห้องและชั้นที่ลบแล้วแต่มีประวัติ ไม่แสดงบนเว็บและแก้ไขไม่ได้จนกว่าจะกู้คืน
      </p>
      <ArchivedList items={items} />
    </div>
  );
}
