import { formatBaht } from '@tew-resident/shared/money';
import { CalendarClock } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { bookHref, roomHref } from '@/components/floor-plan/PublicRoomLink';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { getSite } from '@/lib/api/server';
import { lineUrl } from '@/lib/contact';

import { loadRoom } from '../load-room';

type Params = { params: Promise<{ roomNumber: string }> };

/**
 * Title and canonical use the number the API returns: /rooms/a101/book is room A101 (AC-18). 404 as
 * the page. A booking step is never indexed (AC-35); T29 replaces this page with the booking form.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { roomNumber } = await params;
  const room = await loadRoom(roomNumber);
  return {
    title: `จองห้อง ${room.number}`,
    alternates: { canonical: bookHref(room.number) },
    robots: { index: false, follow: false },
  };
}

/**
 * P1 placeholder of the booking page (plan T9): online booking opens in P2 (T29); until then the
 * page says so and gives the dorm's phone and LINE. 404 for a room the API does not know.
 */
export default async function BookPage({ params }: Params) {
  const { roomNumber } = await params;
  const room = await loadRoom(roomNumber);
  const site = await getSite().catch(() => null);

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">จองห้อง {room.number}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
        {room.typeName} · {formatBaht(room.rentSatang)}/เดือน
        <RoomStatusBadge status={room.status} />
      </p>

      <section aria-labelledby="soon-heading" className="mt-6 rounded-2xl bg-surface p-5">
        <CalendarClock aria-hidden="true" className="size-8 text-primary" />
        <h2 id="soon-heading" className="mt-2 text-xl font-semibold text-ink">
          เปิดจองออนไลน์เร็ว ๆ นี้
        </h2>
        <p className="mt-1 text-ink">ระหว่างนี้ติดต่อหอพักเพื่อจองห้องหรือนัดดูห้องได้เลย</p>
        <ContactButtons
          phone={site?.phone ?? null}
          lineUrl={lineUrl(site?.lineId)}
          lineId={site?.lineId}
          className="mt-4"
        />
      </section>

      <Link href={roomHref(room.number)} className={`${buttonVariants({ variant: 'ghost' })} mt-4`}>
        กลับไปที่ห้อง {room.number}
      </Link>
    </div>
  );
}
