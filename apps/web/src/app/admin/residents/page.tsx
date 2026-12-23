import { TENANCY_STATUSES, tenanciesPageSchema } from '@tew-resident/shared/schemas/tenancies';
import type { Metadata } from 'next';

import { TenancyTable } from '@/components/admin/TenancyTable';
import { choiceParam, listHref, pageParam } from '@/lib/admin-list';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ผู้อาศัย' };

type Query = Record<string, string | string[] | undefined>;

/** Tenancies: who lives here, and `?status=ENDED` who has left (AC-16). */
export default async function ResidentsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageRole(['ADMIN']);
  const query = await searchParams;
  const status = choiceParam(query.status, TENANCY_STATUSES) ?? 'ACTIVE';
  const list = await apiGet(
    listHref('/api/admin/tenancies', { status, page: pageParam(query.page) }),
    tenanciesPageSchema,
    { session: 'account' },
  );
  return <TenancyTable list={list} status={status} />;
}
