import type { Me } from '@tew-resident/shared/schemas/auth';
import type { TenanciesPage, TenancyDetail } from '@tew-resident/shared/schemas/tenancies';
import { describe, expect, it } from 'vitest';

import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { audits, day, roomStatus } from './domain';
import { createRoom, createTenancy, createUser } from './factories';
import { assertInvariants } from './invariants';
import { queriesOf } from './query-log';

const t = useTestDb();
const client = useAdminApi(t);
const URL = '/api/admin/tenancies';
const list = (query = '') => client.ok<TenanciesPage>('GET', `${URL}${query}`);

describe('GET /api/admin/tenancies', () => {
  it('is a page, latest start first and always in the same order', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1) ids.push((await createTenancy(t.db)).id);
    const latest = await createTenancy(t.db, { startDate: '2027-02-01' });
    const pages = [1, 2, 3].map((page) => list(`?page=${page}&pageSize=2`));
    const seen = (await Promise.all(pages)).flatMap(({ items, total }) => {
      expect(total).toBe(6);
      return items.map(({ id }) => id);
    });
    expect(seen).toEqual([latest.id, ...ids.sort().reverse()]);
    const count = async (query: string) => (await queriesOf(() => list(query))).queries.length;
    expect(await count('')).toBe(await count('?pageSize=1'));
  });

  it('filters by status and shows the resident and the room', async () => {
    const user = await createUser(t.db, { phone: '0812345678' });
    const room = await createRoom(t.db);
    const active = await createTenancy(t.db, { userId: user.id, roomId: room.id });
    const ended = await createTenancy(t.db, { status: 'ENDED', endDate: '2027-02-01' });
    const page = await list('?status=ACTIVE');
    expect(page).toEqual({
      page: 1,
      pageSize: 20,
      total: 1,
      items: [
        {
          id: active.id,
          status: 'ACTIVE',
          roomNumber: room.number,
          resident: { id: user.id, fullName: user.fullName, email: user.email, phone: user.phone },
          startDate: '2027-01-01',
          endDate: null,
          monthlyRentSatang: 450_000,
          depositSatang: 900_000,
        },
      ],
    });
    expect((await list('?status=ENDED')).items).toMatchObject([
      { id: ended.id, endDate: '2027-02-01' },
    ]);
    expect((await list('?status=')).total).toBe(2);
    expect(errorOf(await client.send('GET', `${URL}?status=OLD`))).toEqual(invalid('status'));
    expect(errorOf(await client.send('GET', `${URL}?pageSize=101`))).toEqual(invalid('pageSize'));
  });
});

describe('POST /api/admin/tenancies/:id/check-out (AC-16)', () => {
  it.each(['AVAILABLE', 'MAINTENANCE'] as const)(
    'ends the tenancy and leaves the room %s',
    async (status) => {
      const user = await createUser(t.db);
      const session = await signIn(t.db, user);
      const me = async () =>
        (await client.api.request({ method: 'GET', url: '/api/auth/me', session })).json<{
          data: Me;
        }>().data;
      const endDate = await day(t.db);
      const tenancy = await createTenancy(t.db, {
        userId: user.id,
        startDate: await day(t.db, -30),
        startWaterReading: 7,
      });
      expect((await me()).isCurrentResident).toBe(true);
      expect(await client.ok<TenancyDetail>('GET', `${URL}/${tenancy.id}`)).toMatchObject({
        status: 'ACTIVE',
        startWaterReading: 7,
        startElectricReading: 0,
        bookingId: null,
        endedBy: null,
      });

      const url = `${URL}/${tenancy.id}/check-out`;
      const body = { endDate, roomStatus: status };
      expect(await client.ok<TenancyDetail>('POST', url, body)).toMatchObject({
        id: tenancy.id,
        status: 'ENDED',
        endDate,
        endedBy: { id: client.admin.id, fullName: client.admin.fullName },
      });
      expect(await roomStatus(t.db, tenancy.roomId)).toBe(status);
      expect((await me()).isCurrentResident).toBe(false);
      expect(await audits(t.db, tenancy.id)).toMatchObject([{ action: 'TENANCY_ENDED' }]);
      expect(errorOf(await client.send('POST', url, body)).code).toBe('INVALID_TRANSITION');
      await assertInvariants(t.db);
    },
  );

  it('refuses a wrong form, a day to come and an unknown id', async () => {
    const tenancy = await createTenancy(t.db, { startDate: await day(t.db, -5) });
    const send = async (body: object, id = tenancy.id) =>
      errorOf(await client.send('POST', `${URL}/${id}/check-out`, body));
    const good = { endDate: await day(t.db), roomStatus: 'AVAILABLE' };
    expect(await send({ ...good, endDate: await day(t.db, 2) })).toEqual(invalid('endDate'));
    expect(await send({ ...good, endDate: await day(t.db, -6) })).toEqual(invalid('endDate'));
    expect(await send({ ...good, roomStatus: 'OCCUPIED' })).toEqual(invalid('roomStatus'));
    expect(await send({ ...good, force: true })).toEqual(invalid('root'));
    for (const id of ['x', client.admin.id]) {
      expect((await send(good, id)).status).toBe(404);
      expect((await client.send('GET', `${URL}/${id}`)).statusCode).toBe(404);
    }
  });
});
