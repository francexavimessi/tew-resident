import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import { verificationRequestedSchema } from '@tew-resident/shared/schemas/verification';
import { visitSlotsSchema } from '@tew-resident/shared/schemas/visit-slots';
import { visitRequestSchema, visitSlotsQuerySchema } from '@tew-resident/shared/schemas/visits';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { noStore } from '../../http/no-store';
import { requestVisit, type VisitIntakeDeps } from './intake';
import { listSlots } from './schedule.service';

/**
 *   GET  /api/public/visit-slots     ?from=&to= (days) → {slots}, each with the places left
 *   POST /api/public/visit-requests  the fields of visitRequestSchema → 202, the same for any email
 *
 * The visit is made when the email is confirmed (modules/verification).
 */
export const publicVisitRoutes: FastifyPluginCallback<VisitIntakeDeps> = (instance, deps, done) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  app.get(
    '/api/public/visit-slots',
    {
      config: { access: 'PUBLIC' },
      schema: {
        querystring: visitSlotsQuerySchema,
        response: { 200: dataEnvelope(visitSlotsSchema) },
      },
    },
    async ({ query }) => ({ data: { slots: await listSlots(deps.db, query) } }),
  );

  app.post(
    '/api/public/visit-requests',
    {
      config: { access: 'PUBLIC' },
      schema: {
        body: visitRequestSchema,
        response: { 202: dataEnvelope(verificationRequestedSchema) },
      },
    },
    async ({ body, ip }, reply) =>
      reply.code(202).send({ data: await requestVisit(deps, body, ip) }),
  );

  done();
};
