import {
  amenitySchema,
  moveInFeeSchema,
  nearbyPlaceSchema,
  roomTagSchema,
} from '@tew-resident/shared/schemas/catalog';
import { roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import { settingsSchema } from '@tew-resident/shared/schemas/settings';
import { adminVisitScheduleSchema } from '@tew-resident/shared/schemas/visits';
import type { Metadata } from 'next';
import { z } from 'zod';

import { SettingsTabs, type SettingsTabsProps } from '@/components/admin/SettingsTabs';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ตั้งค่า' };

async function readView(): Promise<SettingsTabsProps> {
  const get = <Schema extends z.ZodType>(path: `/api/admin/${string}`, schema: Schema) =>
    apiGet(path, schema, { session: 'account' });
  const [settings, schedule, places, fees, tags, amenities, roomTypes] = await Promise.all([
    get('/api/admin/settings', settingsSchema),
    get('/api/admin/settings/visit-schedule', adminVisitScheduleSchema),
    get('/api/admin/nearby-places', z.array(nearbyPlaceSchema)),
    get('/api/admin/move-in-fees', z.array(moveInFeeSchema)),
    get('/api/admin/room-tags', z.array(roomTagSchema)),
    get('/api/admin/amenities', z.array(amenitySchema)),
    get('/api/admin/room-types', z.array(roomTypeSchema)),
  ]);
  const serverNow = Date.now();
  return { settings, schedule, places, fees, tags, amenities, roomTypes, serverNow };
}

/** Everything about the dorm that the site, bookings, viewings and payments use (plan T33). */
export default async function SettingsPage() {
  await requirePageRole(['ADMIN']);
  return <SettingsTabs {...await readView()} />;
}
