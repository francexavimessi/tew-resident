import type { MetadataRoute } from 'next';
import { connection } from 'next/server';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import { getSitemap } from '@/lib/api/server';
import { absoluteUrl } from '@/lib/seo/site-url';

/** The latest of ISO timestamps. */
function latest(first: string, ...rest: string[]): string {
  return rest.reduce((max, time) => (Date.parse(time) > Date.parse(max) ? time : max), first);
}

/**
 * /sitemap.xml (AC-35): /, /rooms, /privacy and every live room, as full URLs on PUBLIC_SITE_URL.
 * Asked of the API on every request, so a new or archived room shows on the next fetch. / and
 * /rooms list every room, so they changed when the profile or any room did.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const { rooms, siteLastModified } = await getSitemap();
  const anyChange = latest(siteLastModified, ...rooms.map((room) => room.lastModified));

  return [
    { url: absoluteUrl('/'), lastModified: anyChange },
    { url: absoluteUrl('/rooms'), lastModified: anyChange },
    { url: absoluteUrl('/privacy'), lastModified: siteLastModified },
    ...rooms.map((room) => ({
      url: absoluteUrl(roomHref(room.number)),
      lastModified: room.lastModified,
    })),
  ];
}
