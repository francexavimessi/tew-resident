/**
 * The public address of the site, from PUBLIC_SITE_URL (plan A6), e.g. https://dorm.example.com.
 * Canonical URLs, og:url, og:image, JSON-LD ids, the sitemap and robots.txt are built on it.
 *
 * It is read when a request is rendered, never at build time, so one image serves any domain
 * (AC-31). Production refuses to guess it, and refuses http: the session cookies and the links in
 * emails need https. `pnpm dev` falls back to its own address.
 */

/** Where `pnpm dev` serves the site. */
const DEV_SITE_URL = 'http://localhost:3000';

const INVALID =
  'PUBLIC_SITE_URL must be an http(s) origin with no path, e.g. https://dorm.example.com';

/** This very machine: the e2e run of the production build has no certificate. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

type Env = Record<string, string | undefined>;

export function siteUrl(env: Env = process.env): URL {
  const value = env.PUBLIC_SITE_URL;
  if (!value) {
    if (env.NODE_ENV === 'production') {
      throw new Error('PUBLIC_SITE_URL must be set in production, e.g. https://dorm.example.com');
    }
    return new URL(DEV_SITE_URL);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(INVALID);
  }
  const isOrigin =
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.pathname === '/' &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password;
  if (!isOrigin || !/^https?:\/\/[^/?#]+\/?$/.test(value)) throw new Error(INVALID);
  if (env.NODE_ENV === 'production' && url.protocol !== 'https:' && !LOOPBACK.has(url.hostname)) {
    throw new Error('PUBLIC_SITE_URL must be https in production, e.g. https://dorm.example.com');
  }
  return new URL(url.origin);
}

/** `path` (which must start with a single "/") as a full URL on the site. */
export function absoluteUrl(path: string, env?: Env): string {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error(`absoluteUrl takes a path on this site, got "${path}"`);
  }
  return new URL(path, siteUrl(env)).toString();
}
