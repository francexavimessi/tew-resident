import type { NotificationsPage } from '@tew-resident/shared/schemas/notifications';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { notifications } from '../src/db/schema';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { createAdmin, createOutboxEvent } from './factories';

const t = useTestDb();
const client = useAdminApi(t);

const URL = '/api/admin/notifications';
const list = (query = '') => client.ok<NotificationsPage>('GET', `${URL}${query}`);
const unread = async (session = client.session) => {
  const res = await client.api.request({ method: 'GET', url: `${URL}/unread-count`, session });
  return res.json<{ data: { unreadCount: number } }>().data.unreadCount;
};

/** Notifications of one admin, oldest first, a minute apart. */
async function notify(recipientUserId: string, count: number) {
  const rows: (typeof notifications.$inferInsert)[] = [];
  for (let n = 1; n <= count; n += 1) {
    rows.push({
      recipientUserId,
      eventId: (await createOutboxEvent(t.db)).id,
      type: 'BOOKING_CREATED',
      title: `มีการจองใหม่ ห้อง ${n}`,
      linkPath: `/admin/bookings?id=${n}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
    });
  }
  return t.db.insert(notifications).values(rows).returning();
}

describe('/api/admin/notifications (AC-32)', () => {
  it('lists the own ones, newest first, a page at a time', async () => {
    await notify(client.admin.id, 3);
    await notify((await createAdmin(t.db)).id, 2);
    const first = await list('?pageSize=2');
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect(first.items.map(({ title }) => title)).toEqual(['มีการจองใหม่ ห้อง 3', 'มีการจองใหม่ ห้อง 2']);
    expect(first.items[0]).toEqual({
      id: expect.any(String),
      type: 'BOOKING_CREATED',
      title: 'มีการจองใหม่ ห้อง 3',
      linkPath: '/admin/bookings?id=3',
      createdAt: '2026-01-01T00:03:00.000Z',
      readAt: null,
    });
    expect((await list('?pageSize=2&page=2')).items).toHaveLength(1);
    for (const query of ['?page=x', '?page=-1']) {
      expect(errorOf(await client.send('GET', URL + query))).toEqual(invalid('page'));
    }
    expect(errorOf(await client.send('GET', `${URL}?pageSize=101`))).toEqual(invalid('pageSize'));
  });

  it('counts 0, 1 and 150 unread', async () => {
    expect(await unread()).toBe(0);
    await notify(client.admin.id, 1);
    expect(await unread()).toBe(1);
    await notify(client.admin.id, 149);
    expect(await unread()).toBe(150);
  });

  it('marks one as read, once', async () => {
    const [first] = await notify(client.admin.id, 2);
    const read = () => client.ok('POST', `${URL}/${first?.id}/read`);
    expect(await read()).toEqual({ unreadCount: 1 });
    const readAt = (await list()).items.find(({ id }) => id === first?.id)?.readAt;
    expect(readAt).toEqual(expect.any(String));
    expect(await read()).toEqual({ unreadCount: 1 });
    expect((await list()).items.find(({ id }) => id === first?.id)?.readAt).toBe(readAt);
  });

  it("never touches another admin's", async () => {
    const other = await createAdmin(t.db);
    const [theirs] = await notify(other.id, 2);
    await notify(client.admin.id, 2);
    for (const id of [theirs?.id, '00000000-0000-4000-8000-000000000000', 'not-an-id']) {
      expect(errorOf(await client.send('POST', `${URL}/${id}/read`)).status).toBe(404);
    }
    expect(await client.ok('POST', `${URL}/read-all`)).toEqual({ unreadCount: 0 });
    expect(await unread()).toBe(0);
    expect(await unread(await signIn(t.db, other))).toBe(2);
    const rows = await t.db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(eq(notifications.recipientUserId, other.id));
    expect(rows).toEqual([{ readAt: null }, { readAt: null }]);
  });
});
