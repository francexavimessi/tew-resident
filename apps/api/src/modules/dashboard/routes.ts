import { dashboardSchema } from '@tew-resident/shared/schemas/dashboard';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { readDashboard } from './service';

/** GET /api/admin/dashboard: rooms by status, occupancy and bookings to decide (AC-25). */
export const dashboardRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  app.get(
    '/api/admin/dashboard',
    { config: { access: 'ADMIN' }, schema: { response: { 200: dataEnvelope(dashboardSchema) } } },
    async () => ({ data: await readDashboard(db) }),
  );
  done();
};
