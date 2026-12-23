import { idParamsSchema, removalSchema } from '@tew-resident/shared/schemas/fields';
import {
  floorChangesSchema,
  floorSchema,
  newFloorSchema,
  removeFloorsSchema,
} from '@tew-resident/shared/schemas/floors';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  adminFloorPlanSchema,
  generatedRoomsSchema,
  generateRoomsSchema,
  removalReportSchema,
} from '@tew-resident/shared/schemas/rooms';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import type { FilesService } from '../files/service';
import { readFloorPlan } from '../rooms/admin-read-model';
import { generateRooms } from '../rooms/generate';
import { removeFloors, singleResult } from '../rooms/removal';
import { restoreFloor } from '../rooms/restore';
import { createFloor, updateFloor } from './service';

const ADMIN = { access: 'ADMIN' } as const;

/**
 * Floors in the back office (AC-17, AC-30, AC-39).
 *
 *   GET    /api/admin/floor-plan                 the plan of the site with ids, tenants and bookings
 *   POST   /api/admin/floors                     {number, label?} → 201, the floor
 *   PATCH  /api/admin/floors/:id                 {number?, label?} → the floor
 *   DELETE /api/admin/floors/:id                 with its rooms → {result: DELETED | ARCHIVED}
 *   POST   /api/admin/floors/remove              {floorIds, dryRun?} → what became of each
 *   POST   /api/admin/floors/:id/restore         → the floor, without its rooms
 *   POST   /api/admin/floors/:id/rooms/generate  many rooms → 201, or 200 with dryRun
 */
export const floorsRoutes: FastifyPluginCallback<{ db: Database; files: FilesService }> = (
  instance,
  { db, files },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  const floor = dataEnvelope(floorSchema);
  const deps = { db, files };

  app.get(
    '/api/admin/floor-plan',
    { config: ADMIN, schema: { response: { 200: dataEnvelope(adminFloorPlanSchema) } } },
    async () => ({ data: await readFloorPlan(db) }),
  );

  app.post(
    '/api/admin/floors',
    { config: ADMIN, schema: { body: newFloorSchema, response: { 201: floor } } },
    async ({ user, body }, reply) =>
      reply.code(201).send({ data: await createFloor(db, user.id, body) }),
  );

  app.patch(
    '/api/admin/floors/:id',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: floorChangesSchema, response: { 200: floor } },
    },
    async ({ user, params, body }) => ({ data: await updateFloor(db, user.id, params.id, body) }),
  );

  app.delete(
    '/api/admin/floors/:id',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, response: { 200: dataEnvelope(removalSchema) } },
    },
    async ({ user, params }) => {
      const report = await removeFloors(deps, user.id, [params.id], { dryRun: false });
      return { data: singleResult(report.floors) };
    },
  );

  app.post(
    '/api/admin/floors/remove',
    {
      config: ADMIN,
      schema: { body: removeFloorsSchema, response: { 200: dataEnvelope(removalReportSchema) } },
    },
    async ({ user, body: { floorIds, dryRun } }) => ({
      data: await removeFloors(deps, user.id, floorIds, { dryRun }),
    }),
  );

  app.post(
    '/api/admin/floors/:id/restore',
    { config: ADMIN, schema: { params: idParamsSchema, response: { 200: floor } } },
    async ({ user, params }) => ({ data: await restoreFloor(db, user.id, params.id) }),
  );

  const generated = dataEnvelope(generatedRoomsSchema);
  app.post(
    '/api/admin/floors/:id/rooms/generate',
    {
      config: ADMIN,
      schema: {
        params: idParamsSchema,
        body: generateRoomsSchema,
        response: { 200: generated, 201: generated },
      },
    },
    async ({ user, params, body }, reply) => {
      const data = await generateRooms(db, user.id, params.id, body);
      return reply.code(data.dryRun ? 200 : 201).send({ data });
    },
  );

  done();
};
