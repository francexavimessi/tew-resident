import { bookerVisitSchema } from '@tew-resident/shared/schemas/booker';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import { confirmationSchema } from '@tew-resident/shared/schemas/verification';
import { directVisitSchema } from '@tew-resident/shared/schemas/visits';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { noStore } from '../../http/no-store';
import { readOwnVisit } from '../booker/items';
import { visitDirectly, type VisitIntakeDeps } from './intake';
import { cancelVisitByBooker } from './service';

/**
 * Viewings with a booker session. Those there are come with GET /api/booker/items.
 *
 *   POST /api/booker/visits             the fields of directVisitSchema. EMAIL scope only.
 *                                       201 VISIT_CREATED, or 200 with why not, both in the form
 *                                       of a confirmed request
 *   POST /api/booker/visits/:id/cancel  → the visit. One that is not theirs is 404
 */
export const bookerVisitRoutes: FastifyPluginCallback<VisitIntakeDeps> = (instance, deps, done) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const { db } = deps;
  app.addHook('onSend', noStore);

  app.post(
    '/api/booker/visits',
    {
      config: { access: 'BOOKER', bookerScope: 'EMAIL' },
      schema: {
        body: directVisitSchema,
        response: { 200: dataEnvelope(confirmationSchema), 201: dataEnvelope(confirmationSchema) },
      },
    },
    async ({ booker, body, ip }, reply) => {
      const data = await visitDirectly(deps, booker, body, ip);
      return reply.code(data.outcome === 'VISIT_CREATED' ? 201 : 200).send({ data });
    },
  );

  app.post(
    '/api/booker/visits/:id/cancel',
    {
      config: { access: 'BOOKER' },
      schema: { params: idParamsSchema, response: { 200: dataEnvelope(bookerVisitSchema) } },
    },
    async ({ booker, params }) => {
      await cancelVisitByBooker(db, booker, params.id);
      return { data: await readOwnVisit(db, booker, params.id) };
    },
  );

  done();
};
