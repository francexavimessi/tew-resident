import cookie from '@fastify/cookie';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import type { Queryable } from '../db/client';
import { loadSession, readSessionToken, type SessionUser } from '../modules/auth/session';
import { DomainError } from './errors';
import { assertMayRead } from './guards';

export interface AuthenticateOptions {
  /** Only for me, password and logout: usable while the password must be changed first. */
  allowPasswordChangePending?: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * The person behind the account session, read from the database now. Throws UNAUTHENTICATED,
     * or PASSWORD_CHANGE_REQUIRED (AC-33). Every guard for accounts (guards.ts) goes through
     * here, so no route can forget the second. A PUBLIC or BOOKER route may not call it.
     */
    authenticate(
      request: FastifyRequest,
      reply: FastifyReply,
      options?: AuthenticateOptions,
    ): Promise<SessionUser>;
  }
  interface FastifyRequest {
    /**
     * Set by `authenticate`. Reading it on a route that did not call it throws: public and booker
     * routes must behave the same whether or not somebody is signed in (AC-8).
     */
    readonly user: SessionUser;
  }
}

/** Adds cookies, `app.authenticate` and `request.user`. Reads no session by itself. */
const plugin: FastifyPluginCallback<{ db: Queryable }> = (app, { db }, done) => {
  const signedIn = new WeakMap<FastifyRequest, SessionUser>();

  void app.register(cookie);
  app.decorateRequest('user', {
    getter(this: FastifyRequest) {
      const user = signedIn.get(this);
      if (!user) throw new Error('request.user was read on a route that does not authenticate');
      return user;
    },
  });
  app.decorate('authenticate', async (request, reply, options = {}) => {
    assertMayRead('account', request.routeOptions.config);
    const token = readSessionToken(request);
    const user = token === null ? null : await loadSession(db, token);
    if (!user) throw new DomainError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');
    // Fastify logs the request with the request's logger and its result with the reply's.
    request.log = request.log.child({ userId: user.id, role: user.role });
    reply.log = request.log;
    if (user.mustChangePassword && !options.allowPasswordChangePending) {
      throw new DomainError('PASSWORD_CHANGE_REQUIRED', 'กรุณาเปลี่ยนรหัสผ่านก่อนใช้งานต่อ');
    }
    signedIn.set(request, user);
    return user;
  });
  done();
};

/** Applies to the whole app, not only to routes inside the plugin (what fastify-plugin does). */
export const authPlugin = Object.assign(plugin, { [Symbol.for('skip-override')]: true });
