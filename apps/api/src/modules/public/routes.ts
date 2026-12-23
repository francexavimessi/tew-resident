import { isRoomNumber } from '@tew-resident/shared/room-numbering';
import {
  dataEnvelope,
  publicRoomDetailSchema,
  publicRoomsQuerySchema,
  publicRoomsSchema,
  publicRoomSuggestionsQuerySchema,
  publicRoomSuggestionsSchema,
  publicRoomTypesSchema,
  publicSiteSchema,
  publicSitemapSchema,
} from '@tew-resident/shared/schemas/public';
import type { FastifyPluginCallback, onSendHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { Queryable } from '../../db/client';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { notFoundHandler } from '../../http/error-handler';
import {
  getRoomDetail,
  getSite,
  getSitemap,
  listRooms,
  listRoomSuggestions,
  listRoomTypes,
} from './read-model';

/**
 * Public API (plan A4, T5), mounted at /api/public. No session is read. Every response, errors
 * included, is `Cache-Control: no-store`, so a change in the database shows on the next request
 * (AC-5, R12). Bodies are serialized through the strict schemas of shared/schemas/public.ts.
 *
 *   GET /site                  dorm profile, counts, price range, indexable
 *   GET /room-types            live room types for the type filter
 *   GET /rooms                 rooms by floor; ?floor=&type=&min=&max= (baht)&available=1
 *   GET /rooms/:roomNumber     room page, any letter case; 404 for an unknown, archived or
 *                              malformed number
 *   GET /room-suggestions      a few available rooms; ?limit=1–12 (6)&exclude=<number>&type=<code>
 *   GET /sitemap               room numbers and last-modified times
 */
export interface PublicRoutesOptions {
  db: Queryable;
  /** SITE_INDEXABLE. */
  indexable: boolean;
}

const noStore: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('cache-control', 'no-store');
  done(null, payload);
};

const PUBLIC = { access: 'PUBLIC' } as const;

const roomParamsSchema = z.object({ roomNumber: z.string() });

export const publicRoutes: FastifyPluginCallback<PublicRoutesOptions> = (
  instance,
  { db, indexable },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  // Unknown /api/public/* paths get the same 404 body, with no-store like the rest.
  app.setNotFoundHandler(notFoundHandler);

  app.get(
    '/site',
    { config: PUBLIC, schema: { response: { 200: dataEnvelope(publicSiteSchema) } } },
    async () => ({
      data: await getSite(db, indexable),
    }),
  );

  app.get(
    '/room-types',
    { config: PUBLIC, schema: { response: { 200: dataEnvelope(publicRoomTypesSchema) } } },
    async () => ({ data: await listRoomTypes(db) }),
  );

  app.get(
    '/rooms',
    {
      config: PUBLIC,
      schema: {
        querystring: publicRoomsQuerySchema,
        response: { 200: dataEnvelope(publicRoomsSchema) },
      },
    },
    async (request) => ({ data: await listRooms(db, request.query) }),
  );

  app.get(
    '/rooms/:roomNumber',
    {
      config: PUBLIC,
      schema: {
        params: roomParamsSchema,
        response: { 200: dataEnvelope(publicRoomDetailSchema) },
      },
    },
    async (request) => {
      const { roomNumber } = request.params;
      // A malformed number cannot be a room: 404 like any unknown room, never 400 or 500.
      const room = isRoomNumber(roomNumber) ? await getRoomDetail(db, roomNumber) : null;
      if (!room) throw new DomainError('NOT_FOUND', GENERIC_MESSAGES.NOT_FOUND);
      return { data: room };
    },
  );

  app.get(
    '/room-suggestions',
    {
      config: PUBLIC,
      schema: {
        querystring: publicRoomSuggestionsQuerySchema,
        response: { 200: dataEnvelope(publicRoomSuggestionsSchema) },
      },
    },
    async (request) => ({ data: await listRoomSuggestions(db, request.query) }),
  );

  app.get(
    '/sitemap',
    { config: PUBLIC, schema: { response: { 200: dataEnvelope(publicSitemapSchema) } } },
    async () => ({ data: await getSitemap(db) }),
  );

  done();
};
