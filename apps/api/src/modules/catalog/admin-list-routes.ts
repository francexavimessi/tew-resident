import { idParamsSchema, orderSchema, removalSchema } from '@tew-resident/shared/schemas/fields';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { AdminList } from './admin-list';

const ADMIN = { access: 'ADMIN' } as const;

/**
 * The routes of one list:
 *
 *   GET    <path>         all items, archived ones too, in the order of the site
 *   POST   <path>         201; the new item comes last
 *   PUT    <path>/order   {ids} → the list; 409 LIST_CHANGED unless these are exactly its items
 *   PATCH  <path>/:id     changes what is sent → the item
 *   DELETE <path>/:id     {result: DELETED | ARCHIVED}
 */
export function registerAdminList<New, Changes, Item>(
  instance: FastifyInstance,
  path: `/api/admin/${string}`,
  list: AdminList<New, Changes, Item>,
  schemas: { item: z.ZodType<Item>; create: z.ZodType<New>; change: z.ZodType<Changes> },
): void {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  const item = dataEnvelope(schemas.item);
  const items = dataEnvelope(z.array(schemas.item));
  // `as New` and `as Changes` below: the type provider cannot resolve the output of a generic
  // schema. The body has been through that very schema.

  app.get(path, { config: ADMIN, schema: { response: { 200: items } } }, async () => ({
    data: await list.list(),
  }));

  app.post(
    path,
    { config: ADMIN, schema: { body: schemas.create, response: { 201: item } } },
    async (request, reply) =>
      reply.code(201).send({ data: await list.create(request.user.id, request.body as New) }),
  );

  app.put(
    `${path}/order`,
    { config: ADMIN, schema: { body: orderSchema, response: { 200: items } } },
    async (request) => ({ data: await list.reorder(request.user.id, request.body.ids) }),
  );

  app.patch(
    `${path}/:id`,
    {
      config: ADMIN,
      schema: { params: idParamsSchema, body: schemas.change, response: { 200: item } },
    },
    async (request) => ({
      data: await list.update(request.user.id, request.params.id, request.body as Changes),
    }),
  );

  app.delete(
    `${path}/:id`,
    {
      config: ADMIN,
      schema: { params: idParamsSchema, response: { 200: dataEnvelope(removalSchema) } },
    },
    async (request) => ({ data: await list.remove(request.user.id, request.params.id) }),
  );
}
