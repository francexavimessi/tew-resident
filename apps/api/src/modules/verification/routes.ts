import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  confirmationSchema,
  confirmCodeRequestSchema,
  linkTokenRequestSchema,
  verificationRequestedSchema,
  verificationStatusSchema,
} from '@tew-resident/shared/schemas/verification';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { noStore } from '../../http/no-store';
import { setBookerCookie } from '../booker/session';
import type { Confirmed, VerificationService } from './service';

/**
 * Proving an email address, for bookings, visits and lookups alike (plan A4, T20).
 *
 *   POST /api/public/verifications/:id/resend    → 202, a new code and link are on their way
 *   POST /api/public/verifications/:id/confirm   {code} → what came of the request + cookie
 *   POST /api/public/verifications/confirm-link  {token} → the same
 *   GET  /api/public/verifications/:id/status    → pending or done; never a cookie (R15)
 *
 * The paths are absolute: mount without a prefix.
 */
export const verificationRoutes: FastifyPluginCallback<{ verification: VerificationService }> = (
  instance,
  { verification },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  function answer(request: FastifyRequest, reply: FastifyReply, { result, session }: Confirmed) {
    if (session) setBookerCookie(request, reply, session);
    return { data: result };
  }

  app.post(
    '/api/public/verifications/:id/resend',
    {
      config: { access: 'PUBLIC' },
      schema: {
        params: idParamsSchema,
        response: { 202: dataEnvelope(verificationRequestedSchema) },
      },
    },
    async (request, reply) =>
      reply.code(202).send({ data: await verification.resend(request.params.id) }),
  );

  app.post(
    '/api/public/verifications/:id/confirm',
    {
      config: { access: 'PUBLIC' },
      schema: {
        params: idParamsSchema,
        body: confirmCodeRequestSchema,
        response: { 200: dataEnvelope(confirmationSchema) },
      },
    },
    async (request, reply) =>
      answer(request, reply, await verification.confirmCode(request.params.id, request.body.code)),
  );

  app.post(
    '/api/public/verifications/confirm-link',
    {
      config: { access: 'PUBLIC' },
      schema: {
        body: linkTokenRequestSchema,
        response: { 200: dataEnvelope(confirmationSchema) },
      },
    },
    async (request, reply) =>
      answer(request, reply, await verification.confirmLink(request.body.token)),
  );

  app.get(
    '/api/public/verifications/:id/status',
    {
      config: { access: 'PUBLIC' },
      schema: {
        params: idParamsSchema,
        response: { 200: dataEnvelope(verificationStatusSchema) },
      },
    },
    async (request) => ({ data: await verification.status(request.params.id) }),
  );

  done();
};
