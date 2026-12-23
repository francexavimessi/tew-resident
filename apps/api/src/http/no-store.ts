import type { onSendHookHandler } from 'fastify';

/** `Cache-Control: no-store` on every response of a plugin, errors included. */
export const noStore: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('cache-control', 'no-store');
  done(null, payload);
};
