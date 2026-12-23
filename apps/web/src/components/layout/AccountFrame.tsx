import type { Me } from '@tew-resident/shared/schemas/auth';
import type { ReactNode } from 'react';

import { getSite } from '@/lib/api/server';

import { SiteFrame } from './SiteFrame';

/** SiteFrame for a signed-in person, whom a guard of lib/auth.ts returned. */
export async function AccountFrame({ me, children }: { me: Me; children: ReactNode }) {
  const site = await getSite().catch(() => null);
  const { fullName, role, isCurrentResident } = me;
  return (
    <SiteFrame site={site} person={{ fullName, role, isCurrentResident }}>
      {children}
    </SiteFrame>
  );
}
