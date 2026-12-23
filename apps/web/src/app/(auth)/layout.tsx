import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import { SiteFrame } from '@/components/layout/SiteFrame';
import { getSite } from '@/lib/api/server';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** Frame of the login and password pages. Rendered per request, as the public pages are. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  await connection();
  return <SiteFrame site={await getSite().catch(() => null)}>{children}</SiteFrame>;
}
