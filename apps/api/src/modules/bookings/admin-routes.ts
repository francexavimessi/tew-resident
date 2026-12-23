import {
  adminBookingDetailSchema,
  adminBookingsPageSchema,
  bookingsQuerySchema,
  checkedInSchema,
} from '@tew-resident/shared/schemas/admin-bookings';
import {
  adminBookingSchema,
  checkInRequestSchema,
  reasonRequestSchema,
} from '@tew-resident/shared/schemas/booking';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { findRoomByNumber } from '../rooms/room-state';
import { checkIn } from '../tenancies/service';
import { listBookings, readBooking } from './admin-read';
import { roomNotAvailable } from './errors';
import { adminCancel, approve, createBooking, reject } from './service';

const ADMIN = { access: 'ADMIN' } as const;
const detail = dataEnvelope(adminBookingDetailSchema);

/**
 * Bookings in the back office (AC-13, AC-15, AC-49, AC-53); the rules are in service.ts.
 *
 *   GET  /api/admin/bookings               ?status=&source=&page=&pageSize= → a page, newest first
 *   POST /api/admin/bookings               for a customer → 201, the booking
 *   GET  /api/admin/bookings/:id           with the history and blocks of the contact
 *   POST /api/admin/bookings/:id/approve   → the booking, as for the next two
 *   POST /api/admin/bookings/:id/reject    {reason}
 *   POST /api/admin/bookings/:id/cancel    {reason}
 *   POST /api/admin/bookings/:id/check-in  {startDate, startWaterReading, startElectricReading}
 *                                          → {tenancyId, userId, account}
 */
export const adminBookingRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  const show = async (id: string) => ({ data: await readBooking(db, id) });

  app.get(
    '/api/admin/bookings',
    {
      config: ADMIN,
      schema: {
        querystring: bookingsQuerySchema,
        response: { 200: dataEnvelope(adminBookingsPageSchema) },
      },
    },
    async (request) => ({ data: await listBookings(db, request.query) }),
  );

  app.post(
    '/api/admin/bookings',
    { config: ADMIN, schema: { body: adminBookingSchema, response: { 201: detail } } },
    async ({ user, body }, reply) => {
      const room = await findRoomByNumber(db, body.roomNumber);
      if (!room) throw roomNotAvailable(false);
      const { id } = await db.transaction((tx) =>
        createBooking(tx, {
          source: 'ADMIN',
          adminId: user.id,
          roomId: room.id,
          moveInDate: body.moveInDate,
          contact: { name: body.contactName, email: body.contactEmail, phone: body.contactPhone },
          adminNote: body.adminNote,
          confirmBlocked: body.confirmBlocked,
        }),
      );
      return reply.code(201).send(await show(id));
    },
  );

  app.get(
    '/api/admin/bookings/:id',
    { config: ADMIN, schema: { params: idParamsSchema, response: { 200: detail } } },
    ({ params }) => show(params.id),
  );

  app.post(
    '/api/admin/bookings/:id/approve',
    { config: ADMIN, schema: { params: idParamsSchema, response: { 200: detail } } },
    async ({ user, params }) => {
      await approve(db, user.id, params.id);
      return show(params.id);
    },
  );

  for (const [action, end] of [
    ['reject', reject],
    ['cancel', adminCancel],
  ] as const) {
    app.post(
      `/api/admin/bookings/:id/${action}`,
      {
        config: ADMIN,
        schema: { params: idParamsSchema, body: reasonRequestSchema, response: { 200: detail } },
      },
      async ({ user, params, body }) => {
        await end(db, user.id, params.id, body.reason);
        return show(params.id);
      },
    );
  }

  app.post(
    '/api/admin/bookings/:id/check-in',
    {
      config: ADMIN,
      schema: {
        params: idParamsSchema,
        body: checkInRequestSchema,
        response: { 200: dataEnvelope(checkedInSchema) },
      },
    },
    async ({ user, params, body }) => ({ data: await checkIn(db, user.id, params.id, body) }),
  );

  done();
};
