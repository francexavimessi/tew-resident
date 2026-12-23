import type { Metadata } from 'next';

import { AvailableRooms } from '@/components/home/AvailableRooms';
import { ContactCard } from '@/components/home/ContactCard';
import { Hero } from '@/components/home/Hero';
import { Highlights } from '@/components/home/Highlights';
import { NearbyPlaces } from '@/components/home/NearbyPlaces';
import { JsonLd } from '@/components/seo/JsonLd';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { getRoomSuggestions, getSite } from '@/lib/api/server';
import { lodgingBusinessJsonLd } from '@/lib/seo/jsonld';
import { homeMetadata } from '@/lib/seo/metadata';
import { siteUrl } from '@/lib/seo/site-url';

const MAX_HOME_ROOMS = 6;

export async function generateMetadata(): Promise<Metadata> {
  return homeMetadata(await getSite().catch(() => null));
}

/** Free rooms to show; the page does without them if only this call fails. */
async function freeRooms(): Promise<PublicRoomCard[]> {
  try {
    return await getRoomSuggestions({ limit: MAX_HOME_ROOMS });
  } catch {
    return [];
  }
}

/**
 * Home page (spec §6): the dorm, its free rooms and the way to them, highlights, nearby places,
 * address and contacts. Rendered on the server for every request (AC-5, AC-34), with the dorm as
 * LodgingBusiness JSON-LD (AC-36).
 */
export default async function HomePage() {
  const [site, rooms] = await Promise.all([getSite(), freeRooms()]);
  return (
    <>
      <JsonLd data={lodgingBusinessJsonLd(site, siteUrl())} />
      <Hero site={site} />
      <div className="mx-auto w-full max-w-6xl space-y-10 px-4 py-8">
        <AvailableRooms rooms={rooms} />
        <Highlights site={site} />
        {site.nearbyPlaces.length > 0 ? (
          <section aria-labelledby="nearby-heading">
            <h2 id="nearby-heading" className="mb-3 text-xl font-semibold text-ink">
              ทำเลและสถานที่ใกล้เคียง
            </h2>
            <NearbyPlaces places={site.nearbyPlaces} />
          </section>
        ) : null}
        <ContactCard site={site} />
      </div>
    </>
  );
}
