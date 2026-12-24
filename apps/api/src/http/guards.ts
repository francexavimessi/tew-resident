import type { FastifyContextConfig, onRequestAsyncHookHandler, onRouteHookHandler } from 'fastify';

import type { SessionUser } from '../modules/auth/session';
import { DomainError } from './errors';

/**
 * Who may use a route (plan A4, AC-8). Every route declares it, and the declaration is what puts
 * the guard in front, so the two cannot differ:
 *
 *   app.get('/api/admin/users', { config: { access: 'ADMIN' }, schema }, handler)
 *
 * Without a valid `config.access` the app does not start. Guards run on `onRequest`, before the
 * body is read and validated: a guest gets 401 whatever they send. Each route also needs a row in
 * test/authz-matrix.ts.
 *
 *   PUBLIC    everyone; no session can be read
 *   BOOKER    a booker session, in `request.booker`; the account session cannot be read.
 *             `bookerScope: 'EMAIL'` also refuses sessions of a manage link, with 403
 *   AUTH      any account, in `request.user`. `allowPasswordChangePending` is for me, password and
 *             logout only
 *   ADMIN     role ADMIN
 *   RESIDENT  role RESIDENT with an ACTIVE tenancy at this moment
 *   FILE      only GET /api/files/:fileId, the one route without a guard in front: whether an
 *             account or a booker session opens a file, or gets 401 or 404, depends on the kind of
 *             the file, so its handler decides (modules/files/access.ts)
 *
 * A guard knows nothing about whose item `:id` is. Services check that in the query itself and end
 * in `orNotFound`: someone else's item is the same 404 as one that does not exist.
 */
export type RouteAccess = 'PUBLIC' | 'BOOKER' | 'AUTH' | 'ADMIN' | 'RESIDENT' | 'FILE';

export interface RegisteredRoute {
  method: string;
  url: string;
  access: RouteAccess;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Required. Optional here only because Fastify's own 404 context has none. */
    access?: RouteAccess;
    /** With BOOKER: only a session for the whole email, not one from a manage link. */
    bookerScope?: 'EMAIL';
    /** With AUTH: usable while the password must be changed first. */
    allowPasswordChangePending?: boolean;
  }
  interface FastifyInstance {
    /**
     * Every route with its access, for the authorization matrix. The HEAD routes that Fastify adds
     * to GET routes are not listed; they have the same guard.
     */
    readonly routes: readonly RegisteredRoute[];
  }
}

/**
 * The most bytes of JSON or text that a route reads into memory, unless it says so itself with
 * `bodyLimit`. More is 413. Uploads have limits of their own (modules/files/multipart.ts).
 *
 * PUBLIC and BOOKER routes read what anybody sends, so theirs is small. Their largest valid body is
 * a request for a viewing: about 6 KB with every Thai character escaped as `\uXXXX` (6 bytes), and
 * a captcha token of 2 KB in it. The other routes read a body only after their guard. The largest
 * there are the settings, about 52 KB in the same form; the schedule of viewings has its own limit.
 */
const OPEN_BODY_LIMIT = 16 * 1024;
export const BODY_LIMIT = 128 * 1024;

const FILE_ROUTE = '/api/files/:fileId';

function requireAuth(allowPasswordChangePending: boolean): onRequestAsyncHookHandler {
  return async (request, reply) => {
    await request.server.authenticate(request, reply, { allowPasswordChangePending });
  };
}

function requireAccount(
  isAllowed: (user: SessionUser) => boolean,
  message: string,
): onRequestAsyncHookHandler {
  return async (request, reply) => {
    const user = await request.server.authenticate(request, reply);
    if (!isAllowed(user)) throw new DomainError('FORBIDDEN', message);
  };
}

const requireAdmin = requireAccount(({ role }) => role === 'ADMIN', 'บัญชีนี้ไม่มีสิทธิ์ใช้งานส่วนนี้');
const requireCurrentResident = requireAccount(
  ({ isCurrentResident }) => isCurrentResident,
  'ส่วนนี้สำหรับผู้อาศัยปัจจุบันเท่านั้น',
);

function requireBooker(scope: 'EMAIL' | undefined): onRequestAsyncHookHandler {
  return async (request, reply) => {
    const booker = await request.server.authenticateBooker(request, reply);
    if (scope === 'EMAIL' && booker.scope !== 'EMAIL') {
      throw new DomainError(
        'FORBIDDEN',
        'ลิงก์นี้ใช้จัดการได้เฉพาะรายการนี้ กรุณายืนยันอีเมลที่ /my/bookings เพื่อจองห้องอื่น',
      );
    }
  };
}

/** The guard for a declaration, or null for none. Throws when the declaration makes no sense. */
function guardFor(config: FastifyContextConfig, url: string): onRequestAsyncHookHandler | null {
  const { access, bookerScope, allowPasswordChangePending } = config;
  if (bookerScope !== undefined && (access !== 'BOOKER' || bookerScope !== 'EMAIL')) {
    throw new Error("config.bookerScope can only be 'EMAIL', with access BOOKER");
  }
  if (allowPasswordChangePending !== undefined && access !== 'AUTH') {
    throw new Error('config.allowPasswordChangePending goes only with access AUTH');
  }
  switch (access) {
    case 'PUBLIC':
      return null;
    case 'BOOKER':
      return requireBooker(bookerScope);
    case 'AUTH':
      return requireAuth(allowPasswordChangePending ?? false);
    case 'ADMIN':
      return requireAdmin;
    case 'RESIDENT':
      return requireCurrentResident;
    case 'FILE':
      if (url !== FILE_ROUTE) throw new Error(`access FILE is only for ${FILE_ROUTE}`);
      return null;
    default:
      throw new Error(
        'config.access must be PUBLIC, BOOKER, AUTH, ADMIN or RESIDENT (see http/guards.ts)',
      );
  }
}

/** Never served: the app does not start with a refused route. It is closed all the same. */
const refuseEveryone: onRequestAsyncHookHandler = () =>
  Promise.reject(new Error('this route has no valid config.access'));

/**
 * What `buildApp` uses to apply all this. Add `onRoute` before any route. `assertDeclared` is for
 * `onReady`: it stops the app from starting and names every refused route at once. (Throwing from
 * `onRoute` inside a plugin would end the process without a log line.)
 */
export function createRouteGuards() {
  const routes: RegisteredRoute[] = [];
  const refused: string[] = [];

  const onRoute: onRouteHookHandler = (route) => {
    const config: FastifyContextConfig = route.config ?? {};
    const methods = [route.method].flat();
    let guard: onRequestAsyncHookHandler | null;
    try {
      guard = guardFor(config, route.url);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      guard = refuseEveryone;
      if (!route.isGeneratedHeadRoute) {
        refused.push(`${methods.join(',')} ${route.url}: ${reason}`);
      }
    }
    // First, so the route's own hooks can already use request.user or request.booker.
    if (guard) route.onRequest = [guard, ...[route.onRequest ?? []].flat()];

    const { access } = config;
    if (access === 'PUBLIC' || access === 'BOOKER') route.bodyLimit ??= OPEN_BODY_LIMIT;
    if (access !== undefined && !route.isGeneratedHeadRoute) {
      routes.push(...methods.map((method) => ({ method, url: route.url, access })));
    }
  };

  const assertDeclared = (): void => {
    if (refused.length > 0) {
      throw new Error(`The app cannot start. Routes without valid access:\n${refused.join('\n')}`);
    }
  };

  return { routes: routes as readonly RegisteredRoute[], onRoute, assertDeclared };
}

/** Throws when code asks for a session that the route's declaration does not allow it to read. */
export function assertMayRead(
  session: 'account' | 'booker',
  { access }: FastifyContextConfig,
): void {
  const refused: (RouteAccess | undefined)[] =
    session === 'account' ? ['PUBLIC', 'BOOKER'] : ['PUBLIC', 'AUTH', 'ADMIN', 'RESIDENT'];
  if (refused.includes(access)) {
    throw new Error(`a route with access ${access} must not read the ${session} session`);
  }
}
