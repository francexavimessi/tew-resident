import { adminBookingsPageSchema } from '@tew-resident/shared/schemas/admin-bookings';
import { BOOKING_STATUSES } from '@tew-resident/shared/schemas/booking';
import type { Metadata } from 'next';

import { BookingTable } from '@/components/admin/BookingTable';
import { choiceParam, listHref, pageParam } from '@/lib/admin-list';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'การจอง' };

type Query = Record<string, string | string[] | undefined>;

/** Bookings: `?status=` is the tab, `?id=` the one that is open, which the browser reads (T31). */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageRole(['ADMIN']);
  const query = await searchParams;
  const status = choiceParam(query.status, BOOKING_STATUSES);
  const list = await apiGet(
    listHref('/api/admin/bookings', { status, page: pageParam(query.page) }),
    adminBookingsPageSchema,
    { session: 'account' },
  );
  return <BookingTable list={list} status={status} />;
}
