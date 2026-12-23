import type { BlocklistItem, BlocklistPage } from '@tew-resident/shared/schemas/contacts';
import type {
  Confirmation,
  VerificationRequested,
} from '@tew-resident/shared/schemas/verification';
import { describe, expect, it } from 'vitest';

import { bookings } from '../src/db/schema';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { PHONE, requestForm, sendForm } from './booking-client';
import { useTestDb } from './db';
import { createAdmin, createRoom } from './factories';
import { codeIn, createTestNotifications } from './mail-capture';
import { queriesOf } from './query-log';
import { BOOKER_EMAIL } from './verification-client';

const t = useTestDb();
const client = useAdminApi(t);
const URL = '/api/admin/blocklist';

const block = (kind: string, value: string, reason = 'จองแล้วไม่มา') =>
  client.ok<BlocklistItem>('POST', URL, { kind, value, reason });
const list = (query = '') => client.ok<BlocklistPage>('GET', `${URL}${query}`);

describe('AC-53: /api/admin/blocklist', () => {
  it('keeps who blocked and unblocked a contact, when and why', async () => {
    const entry = await block('EMAIL', ` ${BOOKER_EMAIL.toUpperCase()} `);
    const createdBy = { id: client.admin.id, fullName: client.admin.fullName };
    expect(entry).toEqual({
      id: expect.any(String),
      kind: 'EMAIL',
      value: BOOKER_EMAIL,
      reason: 'จองแล้วไม่มา',
      createdAt: expect.any(String),
      createdBy,
      removedAt: null,
      removedBy: null,
      removeReason: null,
    });
    const second = await createAdmin(t.db, { fullName: 'ผู้ดูแลสอง' });
    const session = await signIn(t.db, second);
    const url = `${URL}/${entry.id}/unblock`;
    const unblock = (body: object) => client.api.request({ method: 'POST', url, body, session });
    expect(errorOf(await unblock({}))).toEqual(invalid('reason'));
    const removed = await unblock({ reason: 'เข้าใจผิด' });
    expect(removed.statusCode).toBe(200);
    const expected = {
      ...entry,
      removedAt: expect.any(String),
      removedBy: { id: second.id, fullName: 'ผู้ดูแลสอง' },
      removeReason: 'เข้าใจผิด',
    };
    expect(removed.json()).toEqual({ data: expected });
    expect(errorOf(await unblock({ reason: 'ก' }))).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });

    const again = await block('EMAIL', BOOKER_EMAIL);
    const { items, total } = await list();
    expect(total).toBe(2);
    expect(items).toHaveLength(2);
    expect(items).toEqual(expect.arrayContaining([again, expected]));
    expect((await client.audit()).map(({ action }) => action)).toEqual([
      'CONTACT_BLOCKED',
      'CONTACT_UNBLOCKED',
      'CONTACT_BLOCKED',
    ]);
    expect(client.api.logs()).not.toMatch(/sentinel/i);
  });

  it('lists the active and the past ones in pages, with one set of queries', async () => {
    const entries: BlocklistItem[] = [];
    for (let n = 0; n < 4; n += 1) entries.push(await block('PHONE', `081000000${n}`));
    for (const { id } of entries.slice(0, 1)) {
      await client.ok('POST', `${URL}/${id}/unblock`, { reason: 'ก' });
    }
    expect(await list('?status=ACTIVE')).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    expect((await list('?status=REMOVED')).items.map(({ id }) => id)).toEqual([entries[0]?.id]);
    const pages = [await list('?pageSize=3'), await list('?pageSize=3&page=2')];
    expect(pages.map(({ total }) => total)).toEqual([4, 4]);
    const seen = pages.flatMap(({ items }) => items.map(({ id }) => id));
    expect(seen.sort()).toEqual(entries.map(({ id }) => id).sort());
    const count = async (query: string) => (await queriesOf(() => list(query))).queries.length;
    expect(await count('')).toBe(await count('?pageSize=1'));
  });

  it('refuses a wrong form and a contact that is blocked already', async () => {
    const send = async (body: object) => errorOf(await client.send('POST', URL, body));
    const good = { kind: 'PHONE', value: '081-234-5678', reason: 'ก' };
    expect(await send({ ...good, reason: ' ' })).toEqual(invalid('reason'));
    expect(await send({ ...good, value: '1' })).toEqual(invalid('value'));
    expect(await send({ ...good, value: undefined })).toEqual(invalid('value'));
    expect(await send({ ...good, kind: 'EMAIL' })).toEqual(invalid('value'));
    expect(await send({ ...good, kind: 'LINE' })).toEqual(invalid('kind'));
    expect(await send({ ...good, createdBy: client.admin.id })).toEqual(invalid('root'));
    await block('PHONE', good.value);
    expect(await send({ ...good, value: PHONE })).toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
    expect((await list()).total).toBe(1);
    expect(errorOf(await client.send('GET', `${URL}?status=x`))).toEqual(invalid('status'));
    for (const id of ['x', client.admin.id]) {
      const res = await client.send('POST', `${URL}/${id}/unblock`, { reason: 'ก' });
      expect(res.statusCode).toBe(404);
    }
  });

  it('a blocked email learns it after the code, and books again once unblocked', async () => {
    const room = await createRoom(t.db);
    const n = createTestNotifications(t.db);
    const tryToBook = async () => {
      const form = await requestForm(t.db, room.number);
      const sent = await sendForm(client, '/api/public/booking-requests', form);
      expect(sent.statusCode).toBe(202);
      const { verificationId } = sent.json<{ data: VerificationRequested }>().data;
      await n.runOnce();
      const res = await client.api.request({
        method: 'POST',
        url: `/api/public/verifications/${verificationId}/confirm`,
        body: { code: codeIn(n.mail.to(BOOKER_EMAIL).at(-1)) },
      });
      return { cookies: res.cookies, ...res.json<{ data: Confirmation }>().data };
    };
    const { id } = await block('EMAIL', BOOKER_EMAIL, 'REASON-X');
    expect(await tryToBook()).toEqual({
      cookies: [],
      outcome: 'CONTACT_BLOCKED',
      message: 'กรุณาติดต่อหอพัก',
    });
    expect(await t.db.$count(bookings)).toBe(0);
    await client.ok('POST', `${URL}/${id}/unblock`, { reason: 'ก' });
    expect((await tryToBook()).outcome).toBe('BOOKING_CREATED');
  });
});
