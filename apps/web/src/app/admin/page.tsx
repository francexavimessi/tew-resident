import { dashboardSchema } from '@tew-resident/shared/schemas/dashboard';
import type { Metadata } from 'next';

import { DashboardView } from '@/components/admin/DashboardView';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ภาพรวม' };

/** The home page of an admin (AC-25). T42 adds bills and repairs. */
export default async function AdminPage() {
  await requirePageRole(['ADMIN']);
  const dashboard = await apiGet('/api/admin/dashboard', dashboardSchema, { session: 'account' });
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold text-ink">ภาพรวม</h1>
      <DashboardView dashboard={dashboard} />
    </>
  );
}
