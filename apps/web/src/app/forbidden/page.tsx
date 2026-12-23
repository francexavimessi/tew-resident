import type { Metadata } from 'next';
import { forbidden } from 'next/navigation';
import { connection } from 'next/server';

import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** The 403 page at an address of its own (plan A5). Guards show it in place instead. */
export default async function ForbiddenPage() {
  await connection();
  forbidden();
}
