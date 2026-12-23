import { maskEmail } from '@tew-resident/shared/email';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  bookerLookupRequestSchema,
  bookerSessionSchema,
  linkTokenRequestSchema,
  TURNSTILE_ACTIONS,
  verificationRequestedSchema,
} from '@tew-resident/shared/schemas/verification';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { CaptchaVerifier } from '../../captcha/verifier';
import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import type { VerificationService } from '../verification/service';
import { exchangeManageLink } from './manage-links';
import { clearBookerCookie, revokeBookerSession, setBookerCookie } from './session';

/**
 * How bookers without an account get in and out (plan A4, T20).
 *
 *   POST /api/public/booker-lookup          {email, turnstileToken} → 202, the same for any email
 *   POST /api/public/manage-links/exchange  {token} of an emailed link → session info + cookie
 *   GET  /api/booker/session                masked email and scope
 *   POST /api/booker/logout                 ends this session
 *
 * The paths are absolute: mount without a prefix.
 */
export interface BookerRoutesOptions {
  db: Database;
  captcha: CaptchaVerifier;
  verification: VerificationService;
}

const sessionResponse = dataEnvelope(bookerSessionSchema);

export const bookerRoutes: FastifyPluginCallback<BookerRoutesOptions> = (
  instance,
  { db, captcha, verification },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  app.post(
    '/api/public/booker-lookup',
    {
      config: { access: 'PUBLIC' },
      schema: {
        body: bookerLookupRequestSchema,
        response: { 202: dataEnvelope(verificationRequestedSchema) },
      },
    },
    async (request, reply) => {
      const { email, turnstileToken } = request.body;
      await captcha.verify(turnstileToken, request.ip, TURNSTILE_ACTIONS.LOOKUP);
      const data = await verification.createRequest({ purpose: 'LOOKUP', email, ip: request.ip });
      return reply.code(202).send({ data });
    },
  );

  app.post(
    '/api/public/manage-links/exchange',
    {
      config: { access: 'PUBLIC' },
      schema: { body: linkTokenRequestSchema, response: { 200: sessionResponse } },
    },
    async (request, reply) => {
      const { email, session } = await exchangeManageLink(db, request.body.token);
      setBookerCookie(request, reply, session);
      return { data: { maskedEmail: maskEmail(email), scope: session.scope } };
    },
  );

  app.get(
    '/api/booker/session',
    { config: { access: 'BOOKER' }, schema: { response: { 200: sessionResponse } } },
    ({ booker }) => ({ data: { maskedEmail: maskEmail(booker.email), scope: booker.scope } }),
  );

  app.post(
    '/api/booker/logout',
    { config: { access: 'BOOKER' }, schema: { response: { 200: dataEnvelope(z.null()) } } },
    async (request, reply) => {
      await revokeBookerSession(db, request.booker.sessionId);
      clearBookerCookie(request, reply);
      return { data: null };
    },
  );

  done();
};
