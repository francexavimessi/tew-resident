import { siteUrl } from '@/lib/seo/site-url';

/** account: residents and admins. booker: someone who proved an email address (T29). */
export type SessionKind = 'account' | 'booker';

const NAMES = { account: 'tr_session', booker: 'tr_booker' } as const;

/**
 * The cookie the API set for this kind of session. On an https site only the `__Host-` one counts:
 * a sibling domain can plant the plain name, and the API cannot tell on the internal network, which
 * is http. The value is opaque, and the cookie can outlive its session: having one never means
 * being signed in.
 */
export function sessionCookieName(kind: SessionKind): string {
  return siteUrl().protocol === 'https:' ? `__Host-${NAMES[kind]}` : NAMES[kind];
}
