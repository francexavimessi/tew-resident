import { type NextRequest, NextResponse } from 'next/server';

import { REQUEST_PATH_HEADER } from '@/lib/request-path';
import { loginHref } from '@/lib/safe-next';
import { sessionCookieName } from '@/lib/session-cookies';

/**
 * A convenience, not a check: without an account cookie the visitor goes straight to the login page
 * and comes back afterwards. Whoever has a cookie, of any kind, still meets the guards of
 * lib/auth.ts, which ask the API; this only tells them the path.
 *
 * Public pages, booking and /my/bookings are not in the matcher: nobody needs an account there.
 */
export function proxy(request: NextRequest): NextResponse {
  const path = request.nextUrl.pathname + request.nextUrl.search;
  if (!request.cookies.has(sessionCookieName('account'))) {
    return NextResponse.redirect(new URL(loginHref(path), request.url));
  }
  const headers = new Headers(request.headers);
  headers.set(REQUEST_PATH_HEADER, path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/resident/:path*',
    '/my/account/:path*',
    '/my/bills/:path*',
    '/change-password',
  ],
};
