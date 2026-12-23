import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * A cookie that holds a session token. Over https it is `__Host-<name>`: browsers accept that only
 * over https, from this exact host, with `Path=/`. Over http, which is this machine only, browsers
 * refuse Secure cookies, so it is plain `<name>`.
 */
export interface SessionCookie {
  /** Call it only after the transaction that wrote the session has committed. */
  set: (request: FastifyRequest, reply: FastifyReply, token: string, maxAgeSeconds: number) => void;
  clear: (request: FastifyRequest, reply: FastifyReply) => void;
  /**
   * The token a request carries. The web server passes the visitor's cookie on over the internal
   * http network, so the `__Host-` name counts on http too: only an https page can have set it. The
   * plain name never counts on https, where a sibling domain could have planted it.
   */
  read: (request: FastifyRequest) => string | null;
}

export function sessionCookie(name: string): SessionCookie {
  const secureName = `__Host-${name}`;
  /** `request.protocol` believes X-Forwarded-Proto only from TRUSTED_PROXIES. */
  const cookieFor = (request: FastifyRequest) => {
    const secure = request.protocol === 'https';
    return {
      name: secure ? secureName : name,
      options: { path: '/', httpOnly: true, sameSite: 'lax', secure } as const,
    };
  };
  return {
    set(request, reply, token, maxAge) {
      const cookie = cookieFor(request);
      reply.setCookie(cookie.name, token, { ...cookie.options, maxAge });
    },
    clear(request, reply) {
      const cookie = cookieFor(request);
      reply.clearCookie(cookie.name, cookie.options);
    },
    read(request) {
      const local = request.protocol === 'https' ? undefined : request.cookies[name];
      return request.cookies[secureName] ?? local ?? null;
    },
  };
}
