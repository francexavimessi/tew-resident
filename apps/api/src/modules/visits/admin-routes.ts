import { adminBookingDetailSchema } from '@tew-resident/shared/schemas/admin-bookings';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  adminVisitDetailSchema,
  adminVisitScheduleSchema,
  adminVisitsSchema,
  bookFromVisitSchema,
  rescheduleRequestSchema,
  visitCancelRequestSchema,
  visitScheduleChangesSchema,
  visitsQuerySchema,
} from '@tew-resident/shared/schemas/visits';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { readBooking } from '../bookings/admin-read';
import { createBooking } from '../bookings/service';
import { listVisits, readVisit } from './admin-read';
import { changeSchedule, readAdminSchedule } from './schedule.service';
import { cancelVisit, confirmVisit, markOutcome, rescheduleVisit } from './service';

const ADMIN = { access: 'ADMIN' } as const;
const detail = { 200: dataEnvelope(adminVisitDetailSchema) };
/** 400 closed days with a note of 100 characters are about 255 KB when those are escaped. */
const SCHEDULE_BODY_LIMIT = 320 * 1024;
const schedule = { 200: dataEnvelope(adminVisitScheduleSchema) };

/**
 * Viewings in the back office (AC-53, AC-54, AC-56); the rules are in service.ts.
 *
 *   GET, PUT /api/admin/settings/visit-schedule   PUT changes the fields that are sent. Both answer
 *                                                 with what is saved and the visits it affects
 *   GET  /api/admin/visits                        ?from=&to=&status= (days) → {visits}, by time
 *   GET  /api/admin/visits/:id                    with the history and blocks of the contact
 *   POST /api/admin/visits/:id/confirm            → the visit, as for the next four
 *   POST /api/admin/visits/:id/reschedule         {slotStartsAt}
 *   POST /api/admin/visits/:id/cancel             {reason}
 *   POST /api/admin/visits/:id/{attended,no-show}
 *   POST /api/admin/visits/:id/book               {roomId, moveInDate, confirmBlocked?} → 201, the
 *                                                 booking
 */
export const adminVisitRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  const show = async (id: string) => ({ data: await readVisit(db, id) });

  app.get(
    '/api/admin/settings/visit-schedule',
    { config: ADMIN, schema: { response: schedule } },
    async () => ({ data: await readAdminSchedule(db) }),
  );

  app.put(
    '/api/admin/settings/visit-schedule',
    {
      config: ADMIN,
      bodyLimit: SCHEDULE_BODY_LIMIT,
      schema: { body: visitScheduleChangesSchema, response: schedule },
    },
    async ({ user, body }) => {
      await changeSchedule(db, user.id, body);
      return { data: await readAdminSchedule(db) };
    },
  );

  app.get(
    '/api/admin/visits',
    {
      config: ADMIN,
      schema: {
        querystring: visitsQuerySchema,
        response: { 200: dataEnvelope(adminVisitsSchema) },
      },
    },
    async ({ query }) => ({ data: { visits: await listVisits(db, query) } }),
  );

  app.get(
    '/api/admin/visits/:id',
    { config: ADMIN, schema: { params: idParamsSchema, response: detail } },
    ({ params }) => show(params.id),
  );

  app.post(
    '/api/admin/visits/:id/confirm',
    { config: ADMIN, schema: { params: idParamsSchema, response: detail } },
    async ({ user, params }) => {
      await confirmVisit(db, user.id, params.id);
      return show(params.id);
    },
  );

  app.post(
    '/api/admin/visits/:id/reschedule',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: rescheduleRequestSchema, response: detail },
    },
    async ({ user, params, body }) => {
      await rescheduleVisit(db, user.id, params.id, new Date(body.slotStartsAt));
      return show(params.id);
    },
  );

  app.post(
    '/api/admin/visits/:id/cancel',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: visitCancelRequestSchema, response: detail },
    },
    async ({ user, params, body }) => {
      await cancelVisit(db, user.id, params.id, body.reason);
      return show(params.id);
    },
  );

  for (const [action, outcome] of [
    ['attended', 'ATTENDED'],
    ['no-show', 'NO_SHOW'],
  ] as const) {
    app.post(
      `/api/admin/visits/:id/${action}`,
      { config: ADMIN, schema: { params: idParamsSchema, response: detail } },
      async ({ user, params }) => {
        await markOutcome(db, user.id, params.id, outcome);
        return show(params.id);
      },
    );
  }

  app.post(
    '/api/admin/visits/:id/book',
    {
      config: ADMIN,
      schema: {
        params: idParamsSchema,
        body: bookFromVisitSchema,
        response: { 201: dataEnvelope(adminBookingDetailSchema) },
      },
    },
    async ({ user, params, body }, reply) => {
      const { id } = await db.transaction((tx) =>
        createBooking(tx, { source: 'VISIT', adminId: user.id, visitId: params.id, ...body }),
      );
      return reply.code(201).send({ data: await readBooking(db, id) });
    },
  );

  done();
};
