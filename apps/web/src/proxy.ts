import { type NextRequest, NextResponse } from 'next/server';

import { REQUEST_PATH_HEADER } from '@/lib/request-path';
import { loginHref } from '@/lib/safe-next';
import { securityPolicy } from '@/lib/security-policy';
import { sessionCookieName } from '@/lib/session-cookies';

/** Pages for people with an account. */
const NEEDS_ACCOUNT = /^\/(admin|resident|my\/account|my\/bills|change-password)(\/|$)/;

/**
 * Runs before every page.
 *
 * The security policy: each answer has a nonce of its own, which Next reads from the header of the
 * request and puts on its scripts (lib/security-policy.ts).
 *
 * The login, for pages that need an account. A convenience, not a check: without an account cookie
 * the visitor goes straight to the login page and comes back afterwards. Whoever has a cookie, of
 * any kind, still meets the guards of lib/auth.ts, which ask the API; this only tells them the path.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  // Only from here, never from the visitor.
  headers.delete(REQUEST_PATH_HEADER);
  if (NEEDS_ACCOUNT.test(pathname)) {
    const path = pathname + search;
    if (!request.cookies.has(sessionCookieName('account'))) {
      return NextResponse.redirect(new URL(loginHref(path), request.url));
    }
    headers.set(REQUEST_PATH_HEADER, path);
  }

  const policy = securityPolicy(Buffer.from(crypto.randomUUID()).toString('base64'));
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  return response;
}

export const config = {
  // Not the files of Next, and not the health check. /api and /media are here only in development.
  matcher: ['/((?!_next/|api/|media/|healthz$).*)'],
};
