import { notificationsPageSchema } from '@tew-resident/shared/schemas/notifications';
import type { Metadata } from 'next';

import { NotificationsView } from '@/components/admin/NotificationsView';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'การแจ้งเตือน' };

/** Every notification of this admin, the newest first (AC-32). */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  await requirePageRole(['ADMIN']);
  const { page } = await searchParams;
  // Anything else in the address is the first page.
  const number = typeof page === 'string' && /^[1-9]\d{0,3}$/.test(page) ? page : '1';
  const list = await apiGet(`/api/admin/notifications?page=${number}`, notificationsPageSchema, {
    session: 'account',
  });
  // Without the key, the items marked read here would keep their marks on the next page.
  return <NotificationsView key={list.page} list={list} />;
}
