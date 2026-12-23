import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import type { Queryable } from '../db/client';
import { type Booker, loadBookerSession, readBookerToken } from '../modules/booker/session';
import { DomainError } from './errors';
import { assertMayRead } from './guards';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * The booker session of this request, read from the database now. Throws UNAUTHENTICATED. The
     * guard of BOOKER routes calls it; handlers use `request.booker`.
     */
    authenticateBooker(request: FastifyRequest, reply: FastifyReply): Promise<Booker>;
  }
  interface FastifyRequest {
    /** On BOOKER routes. Reading it where no booker was authenticated throws. */
    readonly booker: Booker;
  }
}

/**
 * Adds `app.authenticateBooker` and `request.booker`. Reads only the booker cookie, never the
 * account's (AC-8). Needs the cookies that auth-plugin registers.
 */
const plugin: FastifyPluginCallback<{ db: Queryable }> = (app, { db }, done) => {
  const verified = new WeakMap<FastifyRequest, Booker>();

  app.decorateRequest('booker', {
    getter(this: FastifyRequest) {
      const booker = verified.get(this);
      if (!booker) throw new Error('request.booker was read on a route without access BOOKER');
      return booker;
    },
  });
  app.decorate('authenticateBooker', async (request) => {
    assertMayRead('booker', request.routeOptions.config);
    const token = readBookerToken(request);
    const booker = token === null ? null : await loadBookerSession(db, token);
    if (!booker) {
      throw new DomainError('UNAUTHENTICATED', 'กรุณายืนยันอีเมลเพื่อดูการจองและนัดของคุณ');
    }
    verified.set(request, booker);
    return booker;
  });
  done();
};

/** Applies to the whole app, not only to routes inside the plugin (what fastify-plugin does). */
export const bookerPlugin = Object.assign(plugin, { [Symbol.for('skip-override')]: true });
