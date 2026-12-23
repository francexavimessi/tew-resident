import type { onRequestHookHandler } from 'fastify';

import { DomainError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * CSRF protection for every route (plan A4), next to `SameSite=Lax`: a request that may change
 * something must come from a page of the site. Browsers always send `Origin` with those, and no
 * page can forge it.
 *
 * It is compared with PUBLIC_SITE_URL, not with the Host or X-Forwarded-Host of the request, so it
 * works the same behind Caddy and behind the rewrite of `next dev` (browser on port 3000, API on
 * 4000), and no header can widen it.
 */
export function originCheck(siteOrigin: string): onRequestHookHandler {
  return (request, _reply, done) => {
    // Nothing runs at an unknown path; let it be the usual 404.
    if (
      SAFE_METHODS.has(request.method) ||
      request.is404 ||
      request.headers.origin === siteOrigin
    ) {
      done();
      return;
    }
    done(new DomainError('FORBIDDEN', 'คำขอนี้ไม่ได้มาจากหน้าเว็บของหอพัก กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง'));
  };
}
