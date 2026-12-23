import {
  blocklistEntrySchema,
  blocklistPageSchema,
  blocklistQuerySchema,
  newBlockSchema,
} from '@tew-resident/shared/schemas/contacts';
import { reasonRequestSchema } from '@tew-resident/shared/schemas/booking';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { DomainError } from '../../http/errors';
import { noStore } from '../../http/no-store';
import { listBlocklist, readBlocklistEntry } from './blocklist.read';
import { blockContact, unblockContact } from './blocklist.service';

const ADMIN = { access: 'ADMIN' } as const;
const entryEnvelope = dataEnvelope(blocklistEntrySchema);

/**
 * Blocked contacts (AC-53).
 *
 *   GET  /api/admin/blocklist              ?status=ACTIVE|REMOVED&page=&pageSize= → newest first
 *   POST /api/admin/blocklist              {kind, value, reason} → 201; 409 when blocked already
 *   POST /api/admin/blocklist/:id/unblock  {reason} → the entry, which stays in the list
 */
export const blocklistRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  app.get(
    '/api/admin/blocklist',
    {
      config: ADMIN,
      schema: {
        querystring: blocklistQuerySchema,
        response: { 200: dataEnvelope(blocklistPageSchema) },
      },
    },
    async (request) => ({ data: await listBlocklist(db, request.query) }),
  );

  app.post(
    '/api/admin/blocklist',
    { config: ADMIN, schema: { body: newBlockSchema, response: { 201: entryEnvelope } } },
    async ({ user, body }, reply) => {
      const { entry, created } = await blockContact(db, user.id, body);
      if (!created) {
        throw new DomainError(
          'INVALID_TRANSITION',
          body.kind === 'EMAIL' ? 'อีเมลนี้ถูกบล็อกอยู่แล้ว' : 'เบอร์โทรนี้ถูกบล็อกอยู่แล้ว',
        );
      }
      return reply.code(201).send({ data: await readBlocklistEntry(db, entry.id) });
    },
  );

  app.post(
    '/api/admin/blocklist/:id/unblock',
    {
      config: ADMIN,
      schema: {
        params: idParamsSchema,
        body: reasonRequestSchema,
        response: { 200: entryEnvelope },
      },
    },
    async ({ user, params, body }) => {
      await unblockContact(db, user.id, params.id, body.reason);
      return { data: await readBlocklistEntry(db, params.id) };
    },
  );

  done();
};
