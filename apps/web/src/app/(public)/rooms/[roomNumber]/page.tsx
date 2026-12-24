import { formatBaht } from '@tew-resident/shared/money';
import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { NearbyPlaces } from '@/components/home/NearbyPlaces';
import { AmenityList } from '@/components/room/AmenityList';
import { FloorPlanImage } from '@/components/room/FloorPlanImage';
import { GalleryLightbox } from '@/components/room/GalleryLightbox';
import { MoveInCost } from '@/components/room/MoveInCost';
import { OtherAvailableRooms } from '@/components/room/OtherAvailableRooms';
import { ReassuranceStrip } from '@/components/room/ReassuranceStrip';
import { RoomActions } from '@/components/room/RoomActions';
import { RoomFacts } from '@/components/room/RoomFacts';
import { RoomGallery } from '@/components/room/RoomGallery';
import { StickyActionBar } from '@/components/room/StickyActionBar';
import { TourLink } from '@/components/room/TourLink';
import { UtilityRates } from '@/components/room/UtilityRates';
import { JsonLd } from '@/components/seo/JsonLd';
import type { PublicRoomCard, PublicRoomDetail } from '@/lib/api/public-types';
import { getRoomSuggestions, getSite } from '@/lib/api/server';
import { httpsUrl, lineUrl } from '@/lib/contact';
import { roomProductJsonLd } from '@/lib/seo/jsonld';
import { roomMetadata } from '@/lib/seo/metadata';
import { siteUrl } from '@/lib/seo/site-url';

import { loadRoom } from './load-room';

const MAX_OTHER_ROOMS = 3;

type Params = { params: Promise<{ roomNumber: string }> };

/** Title, description, canonical and the room's cover as og:image (AC-34, AC-43). 404 as the page. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { roomNumber } = await params;
  const [room, site] = await Promise.all([loadRoom(roomNumber), getSite().catch(() => null)]);
  return roomMetadata(room, site);
}

/** Other free rooms for the end of the page, this type first; the page does without them if the API fails. */
async function otherRooms(room: PublicRoomDetail): Promise<PublicRoomCard[]> {
  try {
    return await getRoomSuggestions({
      limit: MAX_OTHER_ROOMS,
      exclude: room.number,
      type: room.typeCode,
    });
  } catch {
    return [];
  }
}

function SectionHeading({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} className="mb-3 text-xl font-semibold text-ink">
      {children}
    </h2>
  );
}

/**
 * Room page (AC-3, AC-42, spec A5), rendered on the server for every request (AC-5, AC-34), with
 * the room as Product + Offer JSON-LD (AC-36).
 * Phones read top to bottom: gallery, facts, price card, details, other rooms, with a bar at the
 * bottom (call / LINE / จองห้องนี้). From 1024px the price card sits beside the page and keeps in
 * view, with the same actions.
 */
export default async function RoomPage({ params }: Params) {
  const { roomNumber } = await params;
  const room = await loadRoom(roomNumber);
  const [site, others] = await Promise.all([getSite().catch(() => null), otherRooms(room)]);

  const line = lineUrl(site?.lineId);
  const phone = site?.phone ?? null;
  const map = httpsUrl(site?.mapUrl);
  const visitsEnabled = site?.features.visitsEnabled ?? false;
  const nearby = site?.nearbyPlaces ?? [];

  return (
    <>
      <JsonLd data={roomProductJsonLd(room, siteUrl())} />
      <div className="mx-auto w-full max-w-6xl px-4 pt-3 pb-12">
        <Link
          href="/rooms"
          className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          ห้องทั้งหมด
        </Link>

        <div className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:gap-x-8">
          <div className="min-w-0 lg:col-start-1">
            <GalleryLightbox items={room.gallery}>
              <RoomGallery roomNumber={room.number} items={room.gallery} />
            </GalleryLightbox>
          </div>

          <div className="min-w-0 lg:col-start-1">
            <RoomFacts room={room} />
          </div>

          <section
            aria-labelledby="price-heading"
            className="lg:col-start-2 lg:row-span-3 lg:row-start-1"
          >
            <div className="space-y-4 rounded-2xl bg-surface p-4 lg:sticky lg:top-4">
              <h2 id="price-heading" className="sr-only">
                ราคาและการจอง
              </h2>
              <div>
                <p>
                  <span className="font-heading text-[28px] leading-none font-bold text-ink">
                    {formatBaht(room.rentSatang)}
                  </span>
                  <span className="text-ink-muted">/เดือน</span>
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  เงินประกัน {formatBaht(room.depositSatang)}
                </p>
              </div>
              <ReassuranceStrip
                lineUrl={line}
                requireDepositSlip={site?.features.requireDepositSlip ?? false}
              />
              <MoveInCost cost={room.moveInCost} />
              <UtilityRates rates={room.rates} />
              <RoomActions
                roomNumber={room.number}
                status={room.status}
                phone={phone}
                lineUrl={line}
                visitsEnabled={visitsEnabled}
              />
            </div>
          </section>

          <div className="min-w-0 space-y-8 lg:col-start-1">
            {room.amenities.length > 0 ? (
              <section aria-labelledby="amenities-heading">
                <SectionHeading id="amenities-heading">สิ่งอำนวยความสะดวก</SectionHeading>
                <AmenityList amenities={room.amenities} />
              </section>
            ) : null}

            {room.floorPlan || room.tourUrl ? (
              <section aria-labelledby="plan-heading" className="space-y-3">
                <SectionHeading id="plan-heading">
                  {room.floorPlan ? 'แผนผังห้อง' : 'วิดีโอและทัวร์ห้อง'}
                </SectionHeading>
                {room.floorPlan ? (
                  <FloorPlanImage plan={room.floorPlan} typeName={room.typeName} />
                ) : null}
                <TourLink url={room.tourUrl} />
              </section>
            ) : null}

            {nearby.length > 0 || map ? (
              <section aria-labelledby="nearby-heading">
                <SectionHeading id="nearby-heading">ทำเลและสถานที่ใกล้เคียง</SectionHeading>
                <NearbyPlaces places={nearby} />
                {map ? (
                  <a
                    href={map}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    เปิดแผนที่<span className="sr-only"> (เปิดในแท็บใหม่)</span>
                  </a>
                ) : null}
              </section>
            ) : null}
          </div>
        </div>

        <div className="mt-10">
          <OtherAvailableRooms rooms={others} />
        </div>
      </div>

      <StickyActionBar
        roomNumber={room.number}
        status={room.status}
        phone={phone}
        lineUrl={line}
        visitsEnabled={visitsEnabled}
      />
    </>
  );
}
