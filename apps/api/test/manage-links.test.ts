import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bookerSessions, bookings, manageTokens, visits } from '../src/db/schema';
import { revokeForItem } from '../src/modules/booker/manage-links';
import type { BookerItem } from '../src/modules/booker/session';
import { createToken, hashToken } from '../src/security/tokens';
import { createTestApi, type TestApi } from './auth-client';
import { useTestDb } from './db';
import { createBooking, createVisit } from './factories';

const t = useTestDb();
let api: TestApi;
beforeEach(() => {
  api = createTestApi(t.db);
});
afterEach(() => api.app.close());

async function linkFor(item: BookerItem): Promise<string> {
  const { token, hash } = createToken();
  await t.db.insert(manageTokens).values({ ...item, tokenHash: hash });
  return token;
}
const exchange = (token: string) =>
  api.request({ method: 'POST', url: '/api/public/manage-links/exchange', body: { token } });

const EMAIL = 'somchai@example.test';

describe('AC-47: a manage link', () => {
  it('opens a session for its one item, as often as it is used', async () => {
    const booking = await createBooking(t.db, { contactEmail: EMAIL });
    const visit = await createVisit(t.db, { contactEmail: EMAIL });
    for (const [item, ids] of [
      [{ bookingId: booking.id }, { bookingId: booking.id, visitId: null }],
      [{ visitId: visit.id }, { bookingId: null, visitId: visit.id }],
    ] as const) {
      const token = await linkFor(item);
      for (let use = 0; use < 2; use += 1) {
        const res = await exchange(token);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ data: { maskedEmail: 'so***@example.test', scope: 'ITEM' } });
        const cookie = res.cookies[0];
        expect(cookie).toMatchObject({ name: '__Host-tr_booker', maxAge: 24 * 3600 });
        const rows = await t.db.select().from(bookerSessions);
        const row = rows.find(({ id }) => id === hashToken(cookie?.value ?? ''));
        expect(row).toMatchObject({ email: EMAIL, scope: 'ITEM', ...ids });
      }
      expect(api.logs()).not.toContain(token);
    }
  });

  it.each(['REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_IN'] as const)(
    'is over when the booking is %s, revoked or not',
    async (status) => {
      const booking = await createBooking(t.db);
      const token = await linkFor({ bookingId: booking.id });
      await t.db.update(bookings).set({ status, rejectReason: 'เหตุผล' });
      const res = await exchange(token);
      expect(res.statusCode).toBe(410);
      expect(res.json()).toMatchObject({ error: { code: 'LINK_EXPIRED' } });
      expect(res.cookies).toEqual([]);
    },
  );

  it.each(['ATTENDED', 'NO_SHOW', 'CANCELLED'] as const)(
    'is over when the visit is %s',
    async (status) => {
      const visit = await createVisit(t.db);
      const token = await linkFor({ visitId: visit.id });
      await t.db.update(visits).set({ status });
      expect((await exchange(token)).statusCode).toBe(410);
    },
  );

  it('a made-up token is 404', async () => {
    for (const token of ['', 'x', 'A'.repeat(43)]) {
      const res = await exchange(token);
      expect(res.statusCode).toBe(404);
      expect(res.cookies).toEqual([]);
    }
  });

  it('revokeForItem ends every link of that item and no other', async () => {
    const [mine, other] = [await createBooking(t.db), await createBooking(t.db)];
    const links = [
      await linkFor({ bookingId: mine.id }),
      await linkFor({ bookingId: mine.id }),
      await linkFor({ bookingId: other.id }),
    ];
    await t.db.transaction((tx) => revokeForItem(tx, { bookingId: mine.id }));
    const answers = [];
    for (const token of links) answers.push((await exchange(token)).statusCode);
    expect(answers).toEqual([410, 410, 200]);
  });
});
