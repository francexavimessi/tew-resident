import { blocklistPageSchema } from '@tew-resident/shared/schemas/contacts';
import type { Metadata } from 'next';

import { BlocklistTable } from '@/components/admin/BlocklistTable';
import { choiceParam, listHref, pageParam } from '@/lib/admin-list';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'รายการบล็อก' };

type Query = Record<string, string | string[] | undefined>;

/** Blocked contacts, and `?status=REMOVED` the ones that were unblocked (AC-53). */
export default async function BlocklistPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageRole(['ADMIN']);
  const query = await searchParams;
  const status = choiceParam(query.status, ['ACTIVE', 'REMOVED']) ?? 'ACTIVE';
  const list = await apiGet(
    listHref('/api/admin/blocklist', { status, page: pageParam(query.page) }),
    blocklistPageSchema,
    { session: 'account' },
  );
  return <BlocklistTable list={list} status={status} />;
}
