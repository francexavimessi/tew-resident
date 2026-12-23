/**
 * TURNSTILE_SITE_KEY: the public half of the Cloudflare Turnstile widget (the secret half belongs to
 * the API). Read when a page is rendered, never at build time, so one image serves any domain.
 * instrumentation.ts reads it once at the start, so a server without it does not come up.
 */

/** Cloudflare's public test key: the widget passes everybody. For development, CI and e2e. */
export const ALWAYS_PASSES_TEST_SITE_KEY = '1x00000000000000000000AA';

const isTestKey = (key: string) => /^[123]x0000/.test(key);

/** A site key has at most 32 characters; the secret key has more. */
const SITE_KEY = /^[0-9A-Za-z_-]{1,32}$/;

export function turnstileSiteKey(env: Record<string, string | undefined> = process.env): string {
  const key = env.TURNSTILE_SITE_KEY;
  const isProduction = env.NODE_ENV === 'production';
  if (!key) {
    if (!isProduction) return ALWAYS_PASSES_TEST_SITE_KEY;
    throw new Error(
      'TURNSTILE_SITE_KEY must be set in production: the site key of the Cloudflare Turnstile widget',
    );
  }
  if (!SITE_KEY.test(key)) {
    throw new Error(
      'TURNSTILE_SITE_KEY is not a site key. Every visitor can read it: use the site key of the ' +
        'Turnstile widget, not the secret key',
    );
  }
  if (isProduction && isTestKey(key) && env.ALLOW_TEST_CAPTCHA !== 'true') {
    throw new Error(
      'TURNSTILE_SITE_KEY must not be a Turnstile test key in production (CI sets ALLOW_TEST_CAPTCHA=true)',
    );
  }
  return key;
}
