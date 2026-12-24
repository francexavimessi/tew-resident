import { bookerBookingSchema, bookerItemsSchema } from '@tew-resident/shared/schemas/booker';
import { directBookingSchema, slipFieldsSchema } from '@tew-resident/shared/schemas/booking';
import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { paymentInfoSchema } from '@tew-resident/shared/schemas/payment-info';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import { confirmationSchema } from '@tew-resident/shared/schemas/verification';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { noStore } from '../../http/no-store';
import { checkUpload } from '../../storage/uploads';
import { listItems, readOwnBooking } from '../booker/items';
import { readUpload, requireFile } from '../files/multipart';
import type { UploadSlots } from '../files/upload-slots';
import { getPaymentInfo } from '../settings/payment-info';
import { bookDirectly, type IntakeDeps } from './intake';
import { attachDepositSlip, cancelByBooker } from './service';

const BOOKER = { access: 'BOOKER' } as const;
const booking = { 200: dataEnvelope(bookerBookingSchema) };

/**
 * What bookers do with a session (AC-8, AC-12, AC-44). An :id that is not theirs is 404.
 *
 *   GET  /api/booker/items                      bookings and visits the session may see
 *   GET  /api/booker/payment-info               where to transfer the deposit to
 *   POST /api/booker/bookings                   multipart: the fields of directBookingSchema and an
 *                                               optional slip in `file`. EMAIL scope only.
 *                                               201 BOOKING_CREATED, or 200 with why not, both in
 *                                               the form of a confirmed request
 *   POST /api/booker/bookings/:id/deposit-slip  multipart, only `file` → the booking
 *   POST /api/booker/bookings/:id/cancel        → the booking
 *
 * The two with a file are 503 SERVER_BUSY while too many are being sent.
 */
export const bookerBookingRoutes: FastifyPluginCallback<
  IntakeDeps & { uploadSlots: UploadSlots }
> = (instance, deps, done) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const { db } = deps;
  app.addHook('onSend', noStore);

  app.get(
    '/api/booker/items',
    { config: BOOKER, schema: { response: { 200: dataEnvelope(bookerItemsSchema) } } },
    async ({ booker }) => ({ data: await listItems(db, booker) }),
  );

  app.get(
    '/api/booker/payment-info',
    { config: BOOKER, schema: { response: { 200: dataEnvelope(paymentInfoSchema) } } },
    async () => ({ data: await getPaymentInfo(db) }),
  );

  app.post(
    '/api/booker/bookings',
    {
      config: { access: 'BOOKER', bookerScope: 'EMAIL' },
      schema: {
        response: { 200: dataEnvelope(confirmationSchema), 201: dataEnvelope(confirmationSchema) },
      },
    },
    async (request, reply) => {
      const data = await deps.uploadSlots(request, async () => {
        const { file, fields } = await readUpload(request);
        const form = directBookingSchema.parse(fields);
        return bookDirectly(deps, request.booker, form, file, request.ip);
      });
      return reply.code(data.outcome === 'BOOKING_CREATED' ? 201 : 200).send({ data });
    },
  );

  app.post(
    '/api/booker/bookings/:id/deposit-slip',
    { config: BOOKER, schema: { params: idParamsSchema, response: booking } },
    async (request) => {
      const { booker, params } = request;
      await deps.uploadSlots(request, async () => {
        const upload = await readUpload(request);
        slipFieldsSchema.parse(upload.fields);
        const data = requireFile(upload);
        await checkUpload({ kind: 'DEPOSIT_SLIP', data });
        await attachDepositSlip(deps, booker, params.id, data);
      });
      return { data: await readOwnBooking(db, booker, params.id) };
    },
  );

  app.post(
    '/api/booker/bookings/:id/cancel',
    { config: BOOKER, schema: { params: idParamsSchema, response: booking } },
    async ({ booker, params }) => {
      await cancelByBooker(db, booker, params.id);
      return { data: await readOwnBooking(db, booker, params.id) };
    },
  );

  done();
};
