import { idParamsSchema } from '@tew-resident/shared/schemas/fields';
import {
  notificationsPageSchema,
  notificationsQuerySchema,
  unreadCountSchema,
} from '@tew-resident/shared/schemas/notifications';
import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { FastifyPluginCallback } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { Database } from '../../db/client';
import { noStore } from '../../http/no-store';
import { countUnread, listNotifications, markAllRead, markRead } from './service';

const ADMIN = { access: 'ADMIN' } as const;
const unread = { 200: dataEnvelope(unreadCountSchema) };

/**
 * The bell (AC-32). An admin sees and marks only their own notifications.
 *
 *   GET  /api/admin/notifications               ?page=&pageSize= → a page, newest first
 *   GET  /api/admin/notifications/unread-count  {unreadCount}
 *   POST /api/admin/notifications/:id/read      {unreadCount}; 404 for another admin's
 *   POST /api/admin/notifications/read-all      {unreadCount}
 */
export const notificationsRoutes: FastifyPluginCallback<{ db: Database }> = (
  instance,
  { db },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);
  const unreadOf = async (adminId: string) => ({
    data: { unreadCount: await countUnread(db, adminId) },
  });

  app.get(
    '/api/admin/notifications',
    {
      config: ADMIN,
      schema: {
        querystring: notificationsQuerySchema,
        response: { 200: dataEnvelope(notificationsPageSchema) },
      },
    },
    async (request) => ({ data: await listNotifications(db, request.user.id, request.query) }),
  );

  app.get(
    '/api/admin/notifications/unread-count',
    { config: ADMIN, schema: { response: unread } },
    (request) => unreadOf(request.user.id),
  );

  app.post(
    '/api/admin/notifications/:id/read',
    { config: ADMIN, schema: { params: idParamsSchema, response: unread } },
    async (request) => {
      await markRead(db, request.user.id, request.params.id);
      return unreadOf(request.user.id);
    },
  );

  app.post(
    '/api/admin/notifications/read-all',
    { config: ADMIN, schema: { response: unread } },
    async (request) => {
      await markAllRead(db, request.user.id);
      return unreadOf(request.user.id);
    },
  );

  done();
};
