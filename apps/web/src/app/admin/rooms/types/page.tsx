import { amenitySchema } from '@tew-resident/shared/schemas/catalog';
import { roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { RoomTypeList } from '@/components/admin/RoomTypeList';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ประเภทห้อง' };

const asAdmin = { session: 'account' } as const;

/** Room types with their photos, floor plan, amenities and tour (AC-30, AC-40). */
export default async function RoomTypesPage() {
  await requirePageRole(['ADMIN']);
  const [roomTypes, amenities] = await Promise.all([
    apiGet('/api/admin/room-types', z.array(roomTypeSchema), asAdmin),
    apiGet('/api/admin/amenities', z.array(amenitySchema), asAdmin),
  ]);
  return (
    <>
      <Link
        href="/admin/rooms"
        prefetch={false}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
      >
        กลับไปหน้าห้อง
      </Link>
      <RoomTypeList roomTypes={roomTypes} amenities={amenities} />
    </>
  );
}
