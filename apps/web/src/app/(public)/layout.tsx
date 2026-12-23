import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import { SiteFrame } from '@/components/layout/SiteFrame';
import { getSite } from '@/lib/api/server';
import { publicPageRobots } from '@/lib/seo/noindex';
import { siteUrl } from '@/lib/seo/site-url';

/**
 * Metadata shared by the public pages (AC-34, AC-35): `metadataBase` makes each page's canonical,
 * og:url and og:image paths absolute on PUBLIC_SITE_URL, and every page is noindex until the API
 * says the site is indexable (SITE_INDEXABLE, read through /api/public/site; noindex when the API
 * cannot say). A page may still set its own robots: the booking step is always noindex.
 *
 * connection(): rendered per request, never prerendered at build time, where PUBLIC_SITE_URL and
 * the API are unknown (AC-5).
 */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const site = await getSite().catch(() => null);
  const robots = publicPageRobots(site?.indexable === true);
  return { metadataBase: siteUrl(), ...(robots ? { robots } : {}) };
}

/**
 * Frame of the public pages, from the dorm profile. If the API is down the frame still renders with
 * a plain name, so the page's error state shows inside it (its own request for the profile fails
 * the same way). It is the same for everybody: UserMenu finds out in the browser who is signed in.
 */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  return <SiteFrame site={await getSite().catch(() => null)}>{children}</SiteFrame>;
}
