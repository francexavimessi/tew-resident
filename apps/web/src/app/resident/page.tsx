import type { Metadata } from 'next';

import { ResidentLanding } from '@/components/resident/ResidentLanding';
import { getSite } from '@/lib/api/server';
import { requireCurrentResident } from '@/lib/auth';
import { lineUrl } from '@/lib/contact';

export const metadata: Metadata = { title: 'ห้องของฉัน' };

/** The home page of a resident. T40 replaces it with the full portal. */
export default async function ResidentPage() {
  const { fullName, residence } = await requireCurrentResident();
  // Without the settings the page still works, only without the contact buttons.
  const site = await getSite().catch(() => null);
  return (
    <ResidentLanding
      fullName={fullName}
      roomNumber={residence.roomNumber}
      phone={site?.phone ?? null}
      lineUrl={lineUrl(site?.lineId)}
      lineId={site?.lineId ?? null}
    />
  );
}
