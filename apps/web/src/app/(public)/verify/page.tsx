import type { Metadata } from 'next';

import { ConfirmEmailLink } from '@/components/verification/ConfirmEmailLink';
import { getSite } from '@/lib/api/server';
import { dormContact } from '@/lib/contact';
import { moveInRange } from '@/lib/move-in';
import { NOINDEX } from '@/lib/seo/noindex';

export const metadata: Metadata = { title: 'ยืนยันอีเมล', robots: NOINDEX };

/** /verify#token=…: the link of a verification email (AC-46). */
export default async function VerifyPage() {
  const site = await getSite().catch(() => null);
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">ยืนยันอีเมล</h1>
      <div className="mt-4 rounded-2xl bg-surface p-5">
        <ConfirmEmailLink
          requiresSlip={site?.features.requireDepositSlip ?? false}
          visitsEnabled={site?.features.visitsEnabled ?? false}
          moveIn={moveInRange()}
          contact={dormContact(site)}
        />
      </div>
    </div>
  );
}
