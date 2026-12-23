import type { MetadataRoute } from 'next';
import { connection } from 'next/server';

import { getSite } from '@/lib/api/server';
import { robotsRules } from '@/lib/seo/noindex';
import { siteUrl } from '@/lib/seo/site-url';

/**
 * /robots.txt (AC-35). Follows `indexable` of /api/public/site, i.e. SITE_INDEXABLE of the API, the
 * one switch for robots.txt and the robots meta tag (see lib/seo/noindex.ts). Made per request:
 * no build-time copy, so changing SITE_INDEXABLE needs no rebuild. If the API cannot answer, the
 * whole site is blocked (R10).
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const site = await getSite().catch(() => null);
  return robotsRules(site?.indexable === true, siteUrl());
}
