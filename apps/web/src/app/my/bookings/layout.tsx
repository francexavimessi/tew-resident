import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { SiteFrame } from '@/components/layout/SiteFrame';
import { getSite } from '@/lib/api/server';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** For bookers, who have no account: no guard, and nothing here asks for one. */
export default async function BookerLayout({ children }: { children: ReactNode }) {
  return <SiteFrame site={await getSite().catch(() => null)}>{children}</SiteFrame>;
}
