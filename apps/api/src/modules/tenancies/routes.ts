import { checkOutRequestSchema } from '@tew-resident/shared/schemas/booking';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  tenanciesPageSchema,
  tenanciesQuerySchema,
  tenancyDetailSchema,
} from '@tew-resident/shared/schemas/tenancies';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { listTenancies, readTenancy } from './read';
import { checkOut } from './service';

const ADMIN = { access: 'ADMIN' } as const;
const detail = { 200: dataEnvelope(tenancyDetailSchema) };

/**
 * Tenancies (AC-16). They start with POST /api/admin/bookings/:id/check-in.
 *
 *   GET  /api/admin/tenancies                ?status=&page=&pageSize= → a page, latest start first
 *   GET  /api/admin/tenancies/:id            with the meter readings
 *   POST /api/admin/tenancies/:id/check-out  {endDate, roomStatus} → the tenancy
 */
export const tenanciesRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  app.get(
    '/api/admin/tenancies',
    {
      config: ADMIN,
      schema: {
        querystring: tenanciesQuerySchema,
        response: { 200: dataEnvelope(tenanciesPageSchema) },
      },
    },
    async (request) => ({ data: await listTenancies(db, request.query) }),
  );

  app.get(
    '/api/admin/tenancies/:id',
    { config: ADMIN, schema: { params: idParamsSchema, response: detail } },
    async ({ params }) => ({ data: await readTenancy(db, params.id) }),
  );

  app.post(
    '/api/admin/tenancies/:id/check-out',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: checkOutRequestSchema, response: detail },
    },
    async ({ user, params, body }) => {
      await checkOut(db, user.id, params.id, body);
      return { data: await readTenancy(db, params.id) };
    },
  );

  done();
};
