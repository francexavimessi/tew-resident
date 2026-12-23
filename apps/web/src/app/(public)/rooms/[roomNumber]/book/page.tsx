import { formatBaht } from '@tew-resident/shared/money';
import type { Metadata } from 'next';
import Link from 'next/link';

import { AlternativeRooms } from '@/components/booking/AlternativeRooms';
import { BookingFlow } from '@/components/booking/BookingFlow';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { bookHref, roomHref } from '@/components/floor-plan/PublicRoomLink';
import { MoveInCost } from '@/components/room/MoveInCost';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { buttonVariants } from '@/components/ui/button';
import type { PublicRoomDetail } from '@/lib/api/public-types';
import { getRoomSuggestions, getSite } from '@/lib/api/server';
import { type DormContact, dormContact } from '@/lib/contact';
import { moveInRange } from '@/lib/move-in';
import { NOINDEX } from '@/lib/seo/noindex';
import { turnstileSiteKey } from '@/lib/turnstile-site-key';

import { loadRoom } from '../load-room';

type Params = { params: Promise<{ roomNumber: string }> };

/**
 * Title and canonical use the number the API returns: /rooms/a101/book is room A101 (AC-18). 404 as
 * the page. A booking step is never indexed (AC-35).
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { roomNumber } = await params;
  const room = await loadRoom(roomNumber);
  return {
    title: `จองห้อง ${room.number}`,
    alternates: { canonical: bookHref(room.number) },
    robots: NOINDEX,
  };
}

/** In place of the form. Also what somebody sees who has just booked the room and loads the page again. */
async function NotAvailable({ room, contact }: { room: PublicRoomDetail; contact: DormContact }) {
  const others = await getRoomSuggestions({
    limit: 3,
    exclude: room.number,
    type: room.typeCode,
  }).catch(() => []);
  return (
    <section aria-labelledby="taken-heading" className="space-y-4 rounded-2xl bg-surface p-5">
      <h2 id="taken-heading" className="text-xl font-semibold text-ink">
        ห้องนี้จองไม่ได้ในตอนนี้
      </h2>
      <p className="text-ink">
        ถ้าคุณเพิ่งจองห้องนี้ ดูสถานะได้ที่หน้า “การจองของฉัน” ถ้ายังไม่ได้จอง เลือกห้องอื่นที่ว่างได้
      </p>
      <Link href="/my/bookings" className={buttonVariants()}>
        ดูการจองของฉัน
      </Link>
      <AlternativeRooms rooms={others} />
      <ContactButtons {...contact} />
    </section>
  );
}

/**
 * The booking page (AC-9, spec A5). Its HTML is the same for everybody, signed in or not. 404 for a
 * room the API does not know.
 */
export default async function BookPage({ params }: Params) {
  const { roomNumber } = await params;
  const room = await loadRoom(roomNumber);
  const site = await getSite().catch(() => null);
  const contact = dormContact(site);
  const isAvailable = room.status === 'AVAILABLE';

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">{`จองห้อง ${room.number}`}</h1>
      <p className="mt-1 mb-4 flex flex-wrap items-center gap-2 text-ink-muted">
        {room.typeName} · {formatBaht(room.rentSatang)}/เดือน
        <RoomStatusBadge status={room.status} />
      </p>
      <BookingFlow
        // Another room is another request: nothing of the last one may stay.
        key={room.number}
        room={{ number: room.number, typeCode: room.typeCode }}
        isAvailable={isAvailable}
        requiresSlip={site?.features.requireDepositSlip ?? false}
        siteKey={turnstileSiteKey()}
        moveIn={moveInRange()}
        contact={contact}
        summary={
          <div className="rounded-2xl bg-surface p-5">
            <MoveInCost cost={room.moveInCost} />
          </div>
        }
        unavailable={isAvailable ? null : await NotAvailable({ room, contact })}
      />
      <Link href={roomHref(room.number)} className={`${buttonVariants({ variant: 'ghost' })} mt-4`}>
        {`กลับไปที่ห้อง ${room.number}`}
      </Link>
    </div>
  );
}
