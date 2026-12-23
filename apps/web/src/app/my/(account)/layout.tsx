import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AccountFrame } from '@/components/layout/AccountFrame';
import { requireAuth } from '@/lib/auth';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** Pages of everyone with an account, former residents included. Not /my/bookings (T29). */
export default async function AccountLayout({ children }: { children: ReactNode }) {
  return <AccountFrame me={await requireAuth()}>{children}</AccountFrame>;
}
