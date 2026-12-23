import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import {
  newAdminSchema,
  temporaryPasswordSchema,
  userChangesSchema,
  userSchema,
  usersPageSchema,
  usersQuerySchema,
} from '@tew-resident/shared/schemas/users';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { createUsersService } from './service';

const ADMIN = { access: 'ADMIN' } as const;

/**
 * Accounts (AC-33); the rules are in service.ts.
 *
 *   GET   /api/admin/users                     ?q=&role=&page=&pageSize= → a page, by name
 *   POST  /api/admin/users                     {email, fullName, password} → 201, a new ADMIN
 *   PATCH /api/admin/users/:id                 {email?, fullName?, phone?, isActive?} → the account
 *   POST  /api/admin/users/:id/reset-password  {temporaryPassword}, shown this once
 */
export const usersRoutes: FastifyPluginCallback<{ db: Database; hmacKey: string }> = (
  instance,
  options,
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const users = createUsersService(options);
  app.addHook('onSend', noStore);

  app.get(
    '/api/admin/users',
    {
      config: ADMIN,
      schema: { querystring: usersQuerySchema, response: { 200: dataEnvelope(usersPageSchema) } },
    },
    async (request) => ({ data: await users.list(request.query) }),
  );

  app.post(
    '/api/admin/users',
    {
      config: ADMIN,
      schema: { body: newAdminSchema, response: { 201: dataEnvelope(userSchema) } },
    },
    async (request, reply) =>
      reply.code(201).send({ data: await users.createAdmin(request.user, request.body) }),
  );

  app.patch(
    '/api/admin/users/:id',
    {
      config: ADMIN,
      schema: {
        params: idParamsSchema,
        body: userChangesSchema,
        response: { 200: dataEnvelope(userSchema) },
      },
    },
    async (request) => ({
      data: await users.update(request.user, request.params.id, request.body),
    }),
  );

  app.post(
    '/api/admin/users/:id/reset-password',
    {
      config: ADMIN,
      schema: { params: idParamsSchema, response: { 200: dataEnvelope(temporaryPasswordSchema) } },
    },
    async (request) => ({
      data: { temporaryPassword: await users.resetPassword(request.user, request.params.id) },
    }),
  );

  done();
};
