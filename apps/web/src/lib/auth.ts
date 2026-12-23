import { type Me, meSchema, type UserRole } from '@tew-resident/shared/schemas/auth';
import { cookies, headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { cache } from 'react';

import { isUnauthenticated } from '@/lib/api/error';
import { apiGet } from '@/lib/api/server';
import { REQUEST_PATH_HEADER } from '@/lib/request-path';
import { changePasswordHref, loginHref } from '@/lib/safe-next';
import { sessionCookieName } from '@/lib/session-cookies';

/**
 * Who is signed in, for Server Components (AC-8). The API decides, on every request.
 *
 * Call a guard in the layout AND in every page below it. The layout answers a full page load before
 * anything is sent, so the status is a real 307 or 403. It is not rendered again when a visitor
 * follows a link inside it, but the page is, so its own guard checks each of those. In one request
 * they share one call of the API. app/guarded-pages.test.ts fails for a page without a guard.
 */

/** The signed-in person, or null. Asks the API: a cookie can outlive its session. */
export const getCurrentUser = cache(async (): Promise<Me | null> => {
  if (!(await cookies()).has(sessionCookieName('account'))) return null;
  try {
    return await apiGet('/api/auth/me', meSchema, { session: 'account' });
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
});

/** This page, as proxy.ts saw it. */
const currentPath = async () => (await headers()).get(REQUEST_PATH_HEADER);

/** The signed-in person, even if they must change their password first. For /change-password. */
export async function requireSession(): Promise<Me> {
  return (await getCurrentUser()) ?? redirect(loginHref(await currentPath()));
}

/** The signed-in person. Others go to the login page, or to change a temporary password first. */
export async function requireAuth(): Promise<Me> {
  const me = await requireSession();
  if (me.mustChangePassword) redirect(changePasswordHref(await currentPath()));
  return me;
}

/** requireAuth, and 403 for any other role. */
export async function requirePageRole(roles: readonly UserRole[]): Promise<Me> {
  const me = await requireAuth();
  return roles.includes(me.role) ? me : forbidden();
}

/** requireAuth, and 403 for anyone who does not live here now: admins and former residents. */
export async function requireCurrentResident(): Promise<
  Me & { residence: NonNullable<Me['residence']> }
> {
  const { residence, ...me } = await requireAuth();
  return me.isCurrentResident && residence ? { ...me, residence } : forbidden();
}
