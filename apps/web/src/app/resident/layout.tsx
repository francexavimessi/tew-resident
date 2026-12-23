import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AccountFrame } from '@/components/layout/AccountFrame';
import { requireCurrentResident } from '@/lib/auth';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { robots: NOINDEX };

/** For people who live here now; 403 for admins and former residents (AC-8, AC-16). */
export default async function ResidentLayout({ children }: { children: ReactNode }) {
  return <AccountFrame me={await requireCurrentResident()}>{children}</AccountFrame>;
}
