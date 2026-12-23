import type { Metadata, MetadataRoute } from 'next';

/**
 * What search engines may index (AC-35, R10, plan A5).
 *
 * One switch decides it: SITE_INDEXABLE of the API, which /api/public/site reports as `indexable`.
 * The web app has no setting of its own, so robots.txt and the robots meta tag can never disagree
 * with the API. It is false by default (the demo data must not be indexed) and anything that cannot
 * be read counts as false.
 */

/** Pages that search engines may crawl once the site is indexable. */
export const ALLOWED_PATHS = ['/', '/rooms', '/privacy'] as const;

/**
 * Never crawled, whatever SITE_INDEXABLE says. robots.txt is plain text, so the routes of later
 * phases (P2 accounts, booking and viewing steps) are listed already. /media stays open so room
 * pictures can be indexed.
 */
export const DISALLOWED_PATHS = [
  '/admin',
  '/resident',
  '/my',
  '/api',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/set-password',
  '/change-password',
  '/verify',
  '/visit',
  '/rooms/*/book',
] as const;

/** robots metadata of a page that is never indexed (booking steps, accounts, admin). */
export const NOINDEX = { index: false, follow: false } as const satisfies Metadata['robots'];

/** robots metadata of a public page: nothing once the site is indexable, NOINDEX before. */
export function publicPageRobots(indexable: boolean): Metadata['robots'] {
  return indexable ? undefined : NOINDEX;
}

/** The rules of /robots.txt. */
export function robotsRules(indexable: boolean, site: URL): MetadataRoute.Robots {
  if (!indexable) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: [...ALLOWED_PATHS], disallow: [...DISALLOWED_PATHS] },
    sitemap: new URL('/sitemap.xml', site).toString(),
  };
}
