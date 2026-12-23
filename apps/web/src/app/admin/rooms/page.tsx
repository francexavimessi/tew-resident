import { amenitySchema, roomTagSchema } from '@tew-resident/shared/schemas/catalog';
import { roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import { adminFloorPlanSchema } from '@tew-resident/shared/schemas/rooms';
import type { Metadata } from 'next';
import { z } from 'zod';

import { AdminFloorPlan } from '@/components/admin/AdminFloorPlan';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ห้อง' };

const asAdmin = { session: 'account' } as const;

/** Floors and rooms: add, change, close for maintenance and remove (AC-17, AC-30, AC-39). */
export default async function AdminRoomsPage() {
  await requirePageRole(['ADMIN']);
  const [plan, roomTypes, tags, amenities] = await Promise.all([
    apiGet('/api/admin/floor-plan', adminFloorPlanSchema, asAdmin),
    apiGet('/api/admin/room-types', z.array(roomTypeSchema), asAdmin),
    apiGet('/api/admin/room-tags', z.array(roomTagSchema), asAdmin),
    apiGet('/api/admin/amenities', z.array(amenitySchema), asAdmin),
  ]);
  return <AdminFloorPlan plan={plan} catalog={{ roomTypes, tags, amenities }} />;
}
