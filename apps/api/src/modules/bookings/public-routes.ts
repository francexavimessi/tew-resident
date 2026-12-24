import { bookingRequestSchema } from '@tew-resident/shared/schemas/booking';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import { verificationRequestedSchema } from '@tew-resident/shared/schemas/verification';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { noStore } from '../../http/no-store';
import { readUpload } from '../files/multipart';
import type { UploadSlots } from '../files/upload-slots';
import { type IntakeDeps, requestBooking } from './intake';

/**
 *   POST /api/public/booking-requests  multipart: the fields of bookingRequestSchema and an optional
 *                                      deposit slip in `file` → 202, the same for any email (R16)
 *
 * 503 SERVER_BUSY while too many are being sent. The booking is made when the email is confirmed
 * (modules/verification).
 */
export const publicBookingRoutes: FastifyPluginCallback<
  IntakeDeps & { uploadSlots: UploadSlots }
> = (instance, deps, done) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  app.post(
    '/api/public/booking-requests',
    {
      config: { access: 'PUBLIC' },
      schema: { response: { 202: dataEnvelope(verificationRequestedSchema) } },
    },
    async (request, reply) => {
      const data = await deps.uploadSlots(request, async () => {
        const { file, fields } = await readUpload(request);
        const form = bookingRequestSchema.parse(fields);
        return requestBooking(deps, form, file, request.ip);
      });
      return reply.code(202).send({ data });
    },
  );

  done();
};
