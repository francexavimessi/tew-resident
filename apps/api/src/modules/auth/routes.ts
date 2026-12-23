import {
  changePasswordRequestSchema,
  loginRequestSchema,
  meSchema,
  passwordResetRequestSchema,
  profileUpdateSchema,
  usePasswordTokenRequestSchema,
} from '@tew-resident/shared/schemas/auth';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type {
  FastifyPluginCallback,
  FastifyReply,
  FastifyRequest,
  onSendHookHandler,
} from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { Database } from '../../db/client';
import { DomainError } from '../../http/errors';
import { createAuthService } from './service';
import {
  clearSessionCookie,
  type Client,
  loadSession,
  type NewSession,
  revokeSession,
  setSessionCookie,
  type SessionUser,
} from './session';

/**
 * Accounts of residents and admins (plan A4, T17). Nobody can sign up: accounts come from check-in,
 * the admin-create command and /admin/users.
 *
 *   POST  /api/auth/login                   {email, password} → me + session cookie
 *   POST  /api/auth/logout                  ends this session
 *   GET   /api/auth/me                      the signed-in person
 *   POST  /api/auth/password-reset/request  {email} → 202, whether or not there is an account
 *   POST  /api/auth/password-token          {token, password} of an emailed link → me + cookie
 *   PATCH /api/me/profile                   {fullName?, phone?} → me
 *   POST  /api/me/password                  {currentPassword, newPassword} → me
 *
 * Every response is `Cache-Control: no-store`. The paths are absolute: mount without a prefix.
 */
export interface AuthRoutesOptions {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
}

const noStore: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('cache-control', 'no-store');
  done(null, payload);
};

/** What someone who must change their password first can still use (AC-33). */
const PASSWORD_CHANGE_PENDING = { access: 'AUTH', allowPasswordChangePending: true } as const;

const meResponse = dataEnvelope(meSchema);
const nothing = dataEnvelope(z.null());

const clientOf = (request: FastifyRequest): Client => ({
  ip: request.ip,
  userAgent: request.headers['user-agent'],
});

const toMe = ({ sessionId: _sessionId, ...me }: SessionUser) => ({ data: me });

export const authRoutes: FastifyPluginCallback<AuthRoutesOptions> = (
  instance,
  { db, hmacKey },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const auth = createAuthService({ db, hmacKey });
  app.addHook('onSend', noStore);

  /** Called after the session was committed: only then does the browser get its cookie. */
  async function signIn(request: FastifyRequest, reply: FastifyReply, session: NewSession) {
    const user = await loadSession(db, session.token);
    // Closed or signed out everywhere in this very moment.
    if (!user) throw new DomainError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');
    setSessionCookie(request, reply, session);
    return toMe(user);
  }

  /** The person of this request after a change to their account. */
  const reloadMe = (request: FastifyRequest, reply: FastifyReply) =>
    app.authenticate(request, reply).then(toMe);

  app.post(
    '/api/auth/login',
    {
      config: { access: 'PUBLIC' },
      schema: { body: loginRequestSchema, response: { 200: meResponse } },
    },
    async (request, reply) =>
      signIn(request, reply, await auth.login(request.body, clientOf(request))),
  );

  app.post(
    '/api/auth/logout',
    { config: PASSWORD_CHANGE_PENDING, schema: { response: { 200: nothing } } },
    async (request, reply) => {
      await revokeSession(db, request.user.sessionId);
      clearSessionCookie(request, reply);
      return { data: null };
    },
  );

  app.get(
    '/api/auth/me',
    { config: PASSWORD_CHANGE_PENDING, schema: { response: { 200: meResponse } } },
    (request) => toMe(request.user),
  );

  app.post(
    '/api/auth/password-reset/request',
    {
      config: { access: 'PUBLIC' },
      schema: { body: passwordResetRequestSchema, response: { 202: nothing } },
    },
    async (request, reply) => {
      await auth.requestReset(request.body.email, request.ip);
      return reply.code(202).send({ data: null });
    },
  );

  app.post(
    '/api/auth/password-token',
    {
      config: { access: 'PUBLIC' },
      schema: { body: usePasswordTokenRequestSchema, response: { 200: meResponse } },
    },
    async (request, reply) => {
      const { token, password } = request.body;
      const session = await auth.consumePasswordToken(token, password, clientOf(request));
      return signIn(request, reply, session);
    },
  );

  app.patch(
    '/api/me/profile',
    {
      config: { access: 'AUTH' },
      schema: { body: profileUpdateSchema, response: { 200: meResponse } },
    },
    async (request, reply) => {
      await auth.updateProfile(request.user.id, request.body);
      return reloadMe(request, reply);
    },
  );

  app.post(
    '/api/me/password',
    {
      config: PASSWORD_CHANGE_PENDING,
      schema: { body: changePasswordRequestSchema, response: { 200: meResponse } },
    },
    async (request, reply) => {
      await auth.changePassword(request.user, request.body, clientOf(request));
      return reloadMe(request, reply);
    },
  );

  done();
};
