/** Turnstile: its script, the frame it opens, and what the script asks. */
const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * The Content-Security-Policy of a page (T34). Next puts the nonce on every script of the page, as
 * long as it is rendered for the request: a page made at build time would not work.
 *
 * Scripts: no 'unsafe-inline' and no 'strict-dynamic', so only our own files, Cloudflare's, and what
 * the server wrote into this answer. Styles may be inline: next/image, the dialogs and React write
 * them, and with pictures, fonts and requests limited to this site a style cannot send anything away.
 *
 * No upgrade-insecure-requests: the local stack is http, and in production Caddy sends HSTS.
 */
export function securityPolicy(nonce: string): string {
  // React makes stack traces with eval() in development only.
  const dev = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' ${TURNSTILE}${dev}`,
    "style-src 'self' 'unsafe-inline'",
    // blob: the preview of a picture before it is uploaded.
    "img-src 'self' data: blob:",
    `connect-src 'self' ${TURNSTILE}`,
    `frame-src ${TURNSTILE}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
