import { unreadCountSchema } from '@tew-resident/shared/schemas/notifications';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AdminFrame } from '@/components/admin/AdminFrame';
import { apiGet, getSite } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** The back office, for admins only. Every page below calls the guard itself, too (lib/auth.ts). */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { fullName, role, isCurrentResident } = await requirePageRole(['ADMIN']);
  // Without either of these the pages still work.
  const [site, unread] = await Promise.all([
    getSite().catch(() => null),
    apiGet('/api/admin/notifications/unread-count', unreadCountSchema, {
      session: 'account',
    }).catch(() => null),
  ]);
  return (
    <AdminFrame
      dormName={site?.name || 'หอพัก'}
      person={{ fullName, role, isCurrentResident }}
      unreadCount={unread?.unreadCount ?? null}
    >
      {children}
    </AdminFrame>
  );
}
