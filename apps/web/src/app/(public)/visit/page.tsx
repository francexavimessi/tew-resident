import { ROOM_NUMBER_PATTERN } from '@tew-resident/shared/room-numbering';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';
import type { Metadata } from 'next';

import { VisitFlow } from '@/components/visits/VisitFlow';
import { getRooms, getSite, getVisitSlots } from '@/lib/api/server';
import { dormContact } from '@/lib/contact';
import type { SearchParams } from '@/lib/rooms-search';
import { NOINDEX } from '@/lib/seo/noindex';
import { turnstileSiteKey } from '@/lib/turnstile-site-key';
import { toVisitRooms } from '@/lib/visit-options';

export const metadata: Metadata = {
  title: 'นัดดูห้อง',
  alternates: { canonical: '/visit' },
  robots: NOINDEX,
};

/**
 * /visit?room=301 (AC-55, spec A5): asks for a viewing without an account. While the dorm takes no
 * viewings the page still opens, for links that were shared, and says how to reach the dorm.
 */
export default async function VisitPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { room } = await searchParams;
  const [site, slots, rooms] = await Promise.all([
    getSite().catch(() => null),
    getVisitSlots(),
    getRooms({ available: '1' }),
  ]);
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">นัดดูห้อง</h1>
      <p className="mt-1 mb-4 text-ink-muted">เลือกห้อง วัน และเวลาที่อยากมาดู</p>
      <VisitFlow
        options={{ today: bangkokDayOf(new Date()), rooms: toVisitRooms(rooms), slots }}
        // Without the profile the slots tell: there are none while viewings are off.
        isEnabled={site?.features.visitsEnabled ?? slots.length > 0}
        // What the page repeats of the address can only be a room number.
        room={typeof room === 'string' && ROOM_NUMBER_PATTERN.test(room) ? room : undefined}
        siteKey={turnstileSiteKey()}
        contact={dormContact(site)}
      />
    </div>
  );
}
