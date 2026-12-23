import { bookerItemsSchema } from '@tew-resident/shared/schemas/booker';
import { paymentInfoSchema } from '@tew-resident/shared/schemas/payment-info';
import { bookerSessionSchema } from '@tew-resident/shared/schemas/verification';
import type { Metadata } from 'next';

import { BookerHome } from '@/components/booker/BookerHome';
import type { BookerView } from '@/components/booker/BookerItems';
import { isUnauthenticated } from '@/lib/api/error';
import { apiGet, getSite } from '@/lib/api/server';
import { dormContact } from '@/lib/contact';
import { turnstileSiteKey } from '@/lib/turnstile-site-key';

export const metadata: Metadata = { title: 'การจองของฉัน' };

const AS_BOOKER = { session: 'booker' } as const;

/** Null without a booker session. Throws when the items cannot be read: "none" would be wrong. */
async function readView(): Promise<BookerView | null> {
  try {
    const [session, items, payment] = await Promise.all([
      apiGet('/api/booker/session', bookerSessionSchema, AS_BOOKER),
      apiGet('/api/booker/items', bookerItemsSchema, AS_BOOKER),
      apiGet('/api/booker/payment-info', paymentInfoSchema, AS_BOOKER).catch(() => null),
    ]);
    return { session, items, payment, serverNow: Date.now() };
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
}

/** /my/bookings (AC-12, AC-47, AC-48): the lookup, or the items of the booker session. */
export default async function MyBookingsPage() {
  const [site, view] = await Promise.all([getSite().catch(() => null), readView()]);
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8">
      <h1 className="mb-4 text-2xl font-semibold text-ink">การจองของฉัน</h1>
      <BookerHome view={view} siteKey={turnstileSiteKey()} contact={dormContact(site)} />
    </div>
  );
}
