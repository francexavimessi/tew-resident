import { z } from 'zod';

import { pageQueryShape, pageSchema } from './fields';

/** Contract of `/api/admin/notifications*`, the bell of the back office (AC-32, T19). */

export const notificationsQuerySchema = z.object(pageQueryShape);

export const notificationSchema = z
  .object({
    id: z.uuid(),
    /** The kind of event, such as BOOKING_CREATED. */
    type: z.string(),
    /** Thai, without contact details. */
    title: z.string(),
    /** Page of the web app that opens the item. */
    linkPath: z.string(),
    createdAt: z.iso.datetime(),
    /** Null: not read yet. */
    readAt: z.iso.datetime().nullable(),
  })
  .strict();

/** GET: newest first. */
export const notificationsPageSchema = pageSchema(notificationSchema);
/** GET …/unread-count, and the answer of POST …/:id/read and …/read-all. */
export const unreadCountSchema = z.object({ unreadCount: z.int().min(0) }).strict();

export type NotificationsQuery = z.output<typeof notificationsQuerySchema>;
export type NotificationItem = z.output<typeof notificationSchema>;
export type NotificationsPage = z.output<typeof notificationsPageSchema>;
