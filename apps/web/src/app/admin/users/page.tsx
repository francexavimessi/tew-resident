import { USER_ROLES } from '@tew-resident/shared/schemas/auth';
import { usersPageSchema } from '@tew-resident/shared/schemas/users';
import type { Metadata } from 'next';

import { usersHref } from '@/components/admin/user-api';
import { UserSearch } from '@/components/admin/UserSearch';
import { choiceParam, pageParam } from '@/lib/admin-list';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';

export const metadata: Metadata = { title: 'ผู้ใช้' };

type Query = Record<string, string | string[] | undefined>;
const MAX_SEARCH = 100;

/** Accounts of residents and admins: `?q=&role=&page=` (AC-33). */
export default async function UsersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const me = await requirePageRole(['ADMIN']);
  const query = await searchParams;
  const role = choiceParam(query.role, USER_ROLES);
  // The API refuses line breaks and the like; anybody can type them into an address.
  const typed = typeof query.q === 'string' ? query.q.replace(/[\s\p{C}]+/gu, ' ') : '';
  const q = typed.trim().slice(0, MAX_SEARCH).trim();
  const list = await apiGet(
    usersHref('/api/admin/users', { q, role, page: pageParam(query.page) }),
    usersPageSchema,
    { session: 'account' },
  );
  return <UserSearch list={list} q={q} role={role} ownId={me.id} />;
}
