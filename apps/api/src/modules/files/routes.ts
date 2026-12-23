import type { FastifyPluginCallback, FastifyReply, onSendHookHandler } from 'fastify';

import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { variesByAccept } from '../../storage/uploads';
import { type ActorResolver, resolveNobody } from './access';
import { type FilesService, isFileId, type ServedFile } from './service';

/**
 * Read routes for uploaded files (plan A4, T3):
 *
 *   GET /media/:fileId/:size       public pictures (ROOM_PHOTO, DORM_IMAGE); size w480, w960, w1600
 *                                  (AVIF or WebP by Accept, Vary: Accept) or og.jpg; cached for good
 *   GET /media/placeholder/:size   the branded placeholder, same sizes; short cache + ETag
 *   GET /api/files/:fileId         private files, by the access resolver; private, no-store, noindex
 *
 * Anything that is not served is 404: unknown ids, sizes, private files under /media, someone
 * else's file. /api/files answers 401 without an account, unless a booker may open the file.
 * Every response carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`,
 * and file names are `<fileId>.<ext>`.
 *
 * Mount with `app.register(filesRoutes, { files, resolveActors })` (no prefix: the paths are
 * absolute). Upload routes belong to the features that own the files (T19, T22, T25, T37, T38).
 */
export interface FilesRoutesOptions {
  files: FilesService;
  /** Who is asking for a private file. Defaults to nobody: every request gets 401. */
  resolveActors?: ActorResolver;
}

const CACHE_PUBLIC = 'public, max-age=31536000, immutable';
/** The placeholder URL stays the same when the profile changes, so caches keep it briefly. */
const CACHE_PLACEHOLDER = 'public, max-age=300';
const CACHE_PRIVATE = 'private, no-store';

function notFound(): DomainError {
  return new DomainError('NOT_FOUND', GENERIC_MESSAGES.NOT_FOUND);
}

function sendFile(reply: FastifyReply, file: ServedFile) {
  return reply
    .header('content-type', file.contentType)
    .header('content-length', String(file.size))
    .header('content-disposition', `inline; filename="${file.filename}"`)
    .send(file.stream);
}

/** True when If-None-Match names this ETag (or `*`). */
function matchesEtag(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === etag || tag === '*');
}

/** On every response of these routes, errors included. */
const fileSecurityHeaders: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-security-policy', 'sandbox');
  done(null, payload);
};

/** On every /api/files response, errors included: never cached, never indexed. */
const privateHeaders: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('cache-control', CACHE_PRIVATE);
  reply.header('x-robots-tag', 'noindex');
  done(null, payload);
};

export const filesRoutes: FastifyPluginCallback<FilesRoutesOptions> = (app, options, done) => {
  const { files, resolveActors = resolveNobody } = options;

  app.addHook('onSend', fileSecurityHeaders);

  // Static segments win over parameters, so /media/placeholder/w480 never reaches the next route.
  app.get<{ Params: { size: string } }>(
    '/media/placeholder/:size',
    { config: { access: 'PUBLIC' } },
    async (request, reply) => {
      const { size } = request.params;
      if (variesByAccept(size)) reply.header('vary', 'Accept');

      const placeholder = await files.openPlaceholder(size, request.headers.accept);
      if (!placeholder) throw notFound();

      reply.header('cache-control', CACHE_PLACEHOLDER).header('etag', placeholder.etag);
      if (matchesEtag(request.headers['if-none-match'], placeholder.etag)) {
        placeholder.stream.destroy();
        return reply.code(304).send();
      }
      return sendFile(reply, placeholder);
    },
  );

  app.get<{ Params: { fileId: string; size: string } }>(
    '/media/:fileId/:size',
    { config: { access: 'PUBLIC' } },
    async (request, reply) => {
      const { fileId, size } = request.params;
      if (variesByAccept(size)) reply.header('vary', 'Accept');

      const file = await files.openPublic(fileId, size, request.headers.accept);
      if (!file) throw notFound();

      reply.header('cache-control', CACHE_PUBLIC);
      return sendFile(reply, file);
    },
  );

  app.get<{ Params: { fileId: string } }>(
    '/api/files/:fileId',
    { config: { access: 'FILE' }, onSend: privateHeaders },
    async (request, reply) => {
      const { fileId } = request.params;
      // A malformed id names no file for anyone, so it is 404 before authentication.
      if (!isFileId(fileId)) throw notFound();

      const actors = await resolveActors(request, reply);
      const file = actors.length === 0 ? null : await files.openPrivate(fileId, actors);
      if (file) return sendFile(reply, file);
      // To a booker, as to a guest, everything else is for accounts: the answer does not tell
      // whether there is such a file. (T22: 404 for a deposit slip of someone else.)
      if (!actors.some(({ kind }) => kind === 'ACCOUNT')) {
        throw new DomainError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบก่อนเปิดไฟล์นี้');
      }
      throw notFound();
    },
  );

  done();
};
