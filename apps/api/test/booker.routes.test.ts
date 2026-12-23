import type { BookerBooking, BookerItems } from '@tew-resident/shared/schemas/booker';
import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  auditLogs,
  bookerSessions,
  bookings,
  files,
  outboxEvents,
  rateEvents,
  settings,
  visitRooms,
} from '../src/db/schema';
import { hashToken } from '../src/security/tokens';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import {
  bookerToken,
  brokenPicture,
  directForm,
  NAME,
  PHONE,
  requestForm,
  sendForm,
  smallPicture,
  withoutInserts,
  yearFromToday,
} from './booking-client';
import { useTestDb } from './db';
import { bookingRow, day, events, roomStatus } from './domain';
import {
  type Booking,
  createBooking,
  createFile,
  createRoom,
  createRoomType,
  createUser,
  createVisit,
  createVisitSlot,
} from './factories';
import { exeRenamedAsJpg, jpegOfSize, jpegWithGps, pdf } from './fixtures/files';
import { assertInvariants } from './invariants';
import { queriesOf } from './query-log';
import { BOOKER_EMAIL, newIp } from './verification-client';

const t = useTestDb();
const client = useAdminApi(t);
const UNKNOWN = '11111111-1111-4111-8111-111111111111';

const get = (url: string, booker?: string) => client.api.request({ method: 'GET', url, booker });
const itemsOf = async (booker: string): Promise<BookerItems> => {
  const res = await get('/api/booker/items', booker);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ data: BookerItems }>().data;
};
const byEmail = (email = BOOKER_EMAIL) => bookerToken(t.db, { scope: 'EMAIL', email });
const byLink = ({ id, contactEmail: email }: Booking) =>
  bookerToken(t.db, { scope: 'ITEM', email, bookingId: id });
const attach = (id: string, booker: string, file: Buffer = pdf()) =>
  sendForm(client, `/api/booker/bookings/${id}/deposit-slip`, {}, file, { booker });
const cancel = (id: string, booker: string) =>
  client.api.request({ method: 'POST', url: `/api/booker/bookings/${id}/cancel`, booker });
const slipStatus = async (id: string | null, who: { booker?: string; session?: string }) =>
  (await client.api.request({ method: 'GET', url: `/api/files/${id}`, ...who })).statusCode;

const mine = (overrides: Parameters<typeof createBooking>[1] = {}) =>
  createBooking(t.db, {
    contactEmail: BOOKER_EMAIL,
    contactName: NAME,
    contactPhone: PHONE,
    ...overrides,
  });

describe('GET /api/booker/items (AC-12)', () => {
  it('shows exactly these fields, with the contact masked', async () => {
    const room = await createRoom(t.db);
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const booking = await mine({
      roomId: room.id,
      depositSlipFileId: slip.id,
      adminNote: 'NOTE-SENTINEL',
      createdByAdminId: client.admin.id,
      source: 'ADMIN',
    });
    const slot = await createVisitSlot(t.db);
    const visit = await createVisit(t.db, {
      slotId: slot.id,
      contactEmail: BOOKER_EMAIL,
      contactName: NAME,
      contactPhone: PHONE,
      note: 'NOTE-SENTINEL',
    });
    const second = await createRoom(t.db);
    for (const { id } of [second, room]) {
      await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: id });
    }

    const res = await get('/api/booker/items', await byEmail());
    expect(res.headers['cache-control']).toBe('no-store');
    const contact = { name: 'สม*** ใจ***', email: 'pi***@example.test', phone: '08x-xxx-5678' };
    expect(res.json()).toEqual({
      data: {
        bookings: [
          {
            id: booking.id,
            roomNumber: room.number,
            status: 'PENDING',
            moveInDate: '2027-01-15',
            rentSatang: 450_000,
            depositSatang: 900_000,
            holdExpiresAt: booking.holdExpiresAt?.toISOString(),
            depositSlipUrl: `/api/files/${slip.id}`,
            contact,
            createdAt: booking.createdAt.toISOString(),
            cancelledBy: null,
            reason: null,
          },
        ],
        visits: [
          {
            id: visit.id,
            status: 'REQUESTED',
            startsAt: slot.startsAt.toISOString(),
            endsAt: slot.endsAt.toISOString(),
            roomNumbers: [room.number, second.number],
            contact,
            createdAt: visit.createdAt.toISOString(),
            cancelledBy: null,
            reason: null,
          },
        ],
      },
    });
    expect(res.body).not.toMatch(/SENTINEL/i);
    expect(res.body).not.toContain(client.admin.id);
    expect(res.body).not.toContain(PHONE);
  });

  it('EMAIL sees all of its own for 180 days, active ones for longer; ITEM sees the one', async () => {
    const old = sql`now() - interval '181 days'`;
    const active = await mine({ status: 'APPROVED', createdAt: old });
    await mine({ status: 'EXPIRED', createdAt: old });
    const recent = await mine({ status: 'EXPIRED', createdAt: sql`now() - interval '179 days'` });
    await createBooking(t.db);
    await createVisit(t.db, { contactEmail: BOOKER_EMAIL, createdAt: old });
    const oldVisit = await createVisit(t.db, { contactEmail: BOOKER_EMAIL, createdAt: old });
    const visit = await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    const ids = (list: { id: string }[]) => list.map(({ id }) => id);

    const all = await itemsOf(await byEmail());
    expect(ids(all.bookings)).toEqual([recent.id, active.id]);
    expect(ids(all.visits)).toEqual([visit.id]);
    const one = await itemsOf(await byLink(recent));
    expect([ids(one.bookings), one.visits]).toEqual([[recent.id], []]);
    const visitLink = { scope: 'ITEM', email: BOOKER_EMAIL, visitId: oldVisit.id } as const;
    const other = await itemsOf(await bookerToken(t.db, visitLink));
    expect([other.bookings, ids(other.visits)]).toEqual([[], [oldVisit.id]]);
  });

  it('gives the reason of the dorm, and says EXPIRED as soon as the hold is over', async () => {
    const at = (minutes: number) => sql`now() - make_interval(mins => ${minutes})`;
    await mine({ status: 'REJECTED', rejectReason: 'ห้องไม่พร้อม', createdAt: at(10) });
    const cancelled = { status: 'CANCELLED', cancelReason: 'ติดต่อไม่ได้' } as const;
    await mine({ ...cancelled, cancelledBy: 'ADMIN', createdAt: at(20) });
    await mine({ ...cancelled, cancelledBy: 'BOOKER', createdAt: at(30) });
    await mine({ holdExpiresAt: at(1), createdAt: at(40) });
    const { bookings: shown } = await itemsOf(await byEmail());
    expect(
      shown.map(({ status, cancelledBy, reason, holdExpiresAt }) => [
        status,
        cancelledBy,
        reason,
        holdExpiresAt,
      ]),
    ).toEqual([
      ['REJECTED', null, 'ห้องไม่พร้อม', null],
      ['CANCELLED', 'ADMIN', 'ติดต่อไม่ได้', null],
      ['CANCELLED', 'BOOKER', null, null],
      ['EXPIRED', null, null, null],
    ]);
  });

  it('takes as many queries for many items as for one', async () => {
    const token = await byEmail();
    const count = async () => (await queriesOf(() => itemsOf(token))).queries.length;
    await mine({ status: 'EXPIRED' });
    await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    const few = await count();
    for (let n = 0; n < 5; n += 1) {
      await mine({ status: 'EXPIRED' });
      await createVisit(t.db, { contactEmail: BOOKER_EMAIL });
    }
    expect(await count()).toBe(few);
  });
});

describe('two bookers, two bookings (R15)', () => {
  it('someone else’s booking is 404 for every action, like one that does not exist', async () => {
    const own = await mine();
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const foreign = await createBooking(t.db, { depositSlipFileId: slip.id });
    const sameEmail = await mine({ status: 'EXPIRED' });
    const before = [await bookingRow(t.db, foreign.id), await bookingRow(t.db, sameEmail.id)];

    const attempts: [string, string][] = [
      [await byEmail(), foreign.id],
      [await byLink(own), foreign.id],
      [await byLink(own), sameEmail.id],
    ];
    for (const [token, id] of attempts) {
      const missing = [await cancel(UNKNOWN, token), await attach(UNKNOWN, token)];
      for (const [n, res] of [await cancel(id, token), await attach(id, token)].entries()) {
        expect(errorOf(res)).toEqual({ status: 404, code: 'NOT_FOUND', fields: [] });
        expect(res.body).toBe(missing[n]?.body);
      }
    }
    expect([await bookingRow(t.db, foreign.id), await bookingRow(t.db, sameEmail.id)]).toEqual(
      before,
    );
    expect(await t.db.$count(rateEvents)).toBe(0);
    expect(await t.db.$count(files)).toBe(1);
  });

  it('a slip opens for the booker of that booking and for admins', async () => {
    const booking = await mine();
    expect((await attach(booking.id, await byEmail())).statusCode).toBe(200);
    const other = await mine({ status: 'EXPIRED' });
    const slip = (await bookingRow(t.db, booking.id)).depositSlipFileId;
    const resident = await signIn(t.db, await createUser(t.db));

    expect(await slipStatus(slip, { booker: await byEmail('PII-Sentinel@example.test') })).toBe(
      200,
    );
    expect(await slipStatus(slip, { booker: await byLink(booking) })).toBe(200);
    expect(await slipStatus(slip, { session: client.session })).toBe(200);
    expect(await slipStatus(slip, { session: resident, booker: await byLink(booking) })).toBe(200);

    expect(await slipStatus(slip, { booker: await byLink(other) })).toBe(404);
    expect(await slipStatus(slip, { booker: await byEmail('x@example.test') })).toBe(404);
    expect(await slipStatus(UNKNOWN, { booker: await byEmail() })).toBe(404);
    expect(await slipStatus(slip, { session: resident })).toBe(404);
    expect(await slipStatus(slip, {})).toBe(401);
    expect(await slipStatus(UNKNOWN, {})).toBe(401);
  });

  it('files of accounts ask a booker to sign in', async () => {
    const { id: ownerUserId } = await createUser(t.db);
    const bill = await createFile(t.db, { kind: 'PAYMENT_SLIP', ownerUserId });
    expect(await slipStatus(bill.id, { booker: await byEmail() })).toBe(401);
  });

  it('without a session, or with a malformed id, nothing is done', async () => {
    const booking = await mine();
    const none = [
      await get('/api/booker/items'),
      await client.api.request({
        method: 'POST',
        url: `/api/booker/bookings/${booking.id}/cancel`,
      }),
      await sendForm(client, `/api/booker/bookings/${booking.id}/deposit-slip`, {}, pdf()),
      await sendForm(client, '/api/booker/bookings', {}),
      await get('/api/booker/payment-info'),
    ];
    expect(none.map((res) => res.statusCode)).toEqual([401, 401, 401, 401, 401]);
    const token = await byEmail();
    expect((await cancel('x', token)).statusCode).toBe(404);
    expect((await attach('%00', token)).statusCode).toBe(404);
  });
});

describe('POST /api/booker/bookings/:id/cancel', () => {
  it('cancels a PENDING one, once, and answers with it', async () => {
    const booking = await mine();
    const token = await byLink(booking);
    const res = await cancel(booking.id, token);
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: BookerBooking }>().data).toMatchObject({
      id: booking.id,
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
      holdExpiresAt: null,
      contact: { phone: '08x-xxx-5678' },
    });
    expect(await roomStatus(t.db, booking.roomId)).toBe('AVAILABLE');
    expect(errorOf(await cancel(booking.id, token)).code).toBe('INVALID_TRANSITION');
  });

  it.each(['APPROVED', 'REJECTED', 'EXPIRED', 'CHECKED_IN'] as const)(
    'a session still open on a booking that is %s can read it but not change it',
    async (status) => {
      const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
      const booking = await mine({ status, rejectReason: 'ก', depositSlipFileId: slip.id });
      const token = await byLink(booking);
      expect((await itemsOf(token)).bookings).toMatchObject([{ id: booking.id, status }]);
      expect(errorOf(await cancel(booking.id, token)).status).toBe(409);
      expect(errorOf(await attach(booking.id, token)).status).toBe(409);
      expect((await bookingRow(t.db, booking.id)).depositSlipFileId).toBe(slip.id);
      expect(await t.db.$count(files)).toBe(1);
    },
  );
});

describe('POST /api/booker/bookings/:id/deposit-slip', () => {
  it('attaches and replaces, without the metadata of the picture', async () => {
    const booking = await mine();
    const token = await byLink(booking);
    const res = await attach(booking.id, token, await jpegWithGps({ width: 300, height: 200 }));
    const url = res.json<{ data: BookerBooking }>().data.depositSlipUrl ?? '';
    const file = await get(url, token);
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect((await sharp(file.rawPayload).metadata()).exif).toBeUndefined();

    const next = await attach(booking.id, token, pdf());
    expect(next.json<{ data: BookerBooking }>().data.depositSlipUrl).not.toBe(url);
    expect((await get(url, token)).statusCode).toBe(404);
    expect(await client.stored()).toHaveLength(1);
    expect(await events(t.db, booking.id)).toEqual([
      'DEPOSIT_SLIP_UPLOADED',
      'DEPOSIT_SLIP_UPLOADED',
    ]);
  });

  it('AC-22: refuses what is no slip, and a hold that is over', async () => {
    const booking = await mine();
    const token = await byEmail();
    const refusals = [
      errorOf(await attach(booking.id, token, exeRenamedAsJpg())),
      errorOf(await attach(booking.id, token, Buffer.alloc(0))),
      errorOf(await attach(booking.id, token, await jpegOfSize(5_242_881))),
      errorOf(
        await sendForm(client, `/api/booker/bookings/${booking.id}/deposit-slip`, {}, undefined, {
          booker: token,
        }),
      ),
      errorOf(
        await sendForm(
          client,
          `/api/booker/bookings/${booking.id}/deposit-slip`,
          { depositSlipFileId: UNKNOWN },
          pdf(),
          { booker: token },
        ),
      ),
    ];
    expect(refusals.map(({ status }) => status)).toEqual([415, 400, 413, 400, 400]);
    expect(await t.db.$count(rateEvents)).toBe(0);
    await t.db.update(bookings).set({ holdExpiresAt: sql`now() - interval '1 minute'` });
    expect(errorOf(await attach(booking.id, token))).toMatchObject({
      status: 409,
      code: 'HOLD_EXPIRED',
    });
    expect(await client.stored()).toEqual([]);
  });

  it('takes ten a day for one booking, then refuses before processing', async () => {
    const booking = await mine();
    const other = await createBooking(t.db);
    const token = await byEmail();
    for (let n = 0; n < 10; n += 1) {
      expect((await attach(booking.id, token)).statusCode).toBe(200);
    }
    const res = await attach(booking.id, token, await brokenPicture());
    expect(errorOf(res)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect((await attach(other.id, await byLink(other))).statusCode).toBe(200);
    // Counted apart from booking requests.
    const room = await createRoom(t.db);
    const form = await requestForm(t.db, room.number);
    expect((await sendForm(client, '/api/public/booking-requests', form)).statusCode).toBe(202);
  });
});

describe('POST /api/booker/bookings: another room with the proven email', () => {
  const book = async (
    booker: string,
    roomNumber: string,
    overrides: Parameters<typeof directForm>[2] = {},
    file?: Buffer,
    ip = newIp(),
  ) => {
    const form = await directForm(t.db, roomNumber, overrides);
    return sendForm(client, '/api/booker/bookings', form, file, { booker, ip });
  };
  const outcome = (res: LightMyRequestResponse, status = 200) => {
    expect(res.statusCode, res.body).toBe(status);
    return res.json<{ data: Confirmation }>().data;
  };
  async function noSlipKept() {
    expect(await t.db.$count(files)).toBe(0);
    expect(await client.stored()).toEqual([]);
  }

  it('books at once, as of the consent now and the email proven before', async () => {
    const token = await byEmail();
    await t.db.update(bookerSessions).set({ createdAt: sql`now() - interval '1 hour'` });
    const [session] = await t.db.select().from(bookerSessions);
    const room = await createRoom(t.db);
    const { bookingId, ...rest } = outcome(await book(token, room.number, {}, pdf()), 201);
    expect(rest).toEqual({ outcome: 'BOOKING_CREATED' });
    const row = await bookingRow(t.db, bookingId ?? '');
    expect(row).toMatchObject({
      status: 'PENDING',
      source: 'WEB',
      contactEmail: BOOKER_EMAIL,
      contactPhone: PHONE,
      emailVerifiedAt: session?.createdAt,
      consentAt: row.createdAt,
      depositSlipFileId: expect.any(String),
    });
    expect(await slipStatus(row.depositSlipFileId, { booker: token })).toBe(200);
    expect(await roomStatus(t.db, room.id)).toBe('RESERVED');
  });

  it('AC-8: the session of a manage link is 403 and changes nothing', async () => {
    const booking = await mine({ status: 'EXPIRED' });
    const room = await createRoom(t.db);
    const res = await book(await byLink(booking), room.number, {}, await brokenPicture());
    expect(errorOf(res)).toEqual({ status: 403, code: 'FORBIDDEN', fields: [] });
    expect(res.body).toContain('/my/bookings');
    expect(await t.db.$count(bookings)).toBe(1);
    expect(await t.db.$count(auditLogs)).toBe(0);
    expect(await t.db.$count(outboxEvents)).toBe(0);
  });

  it('what is wrong with the form is an error with its field', async () => {
    const token = await byEmail();
    const room = await createRoom(t.db);
    const wrong = [
      [{ consent: undefined }, 'consent'],
      [{ contactPhone: '1' }, 'contactPhone'],
      [{ moveInDate: await yearFromToday(t.db, 1) }, 'moveInDate'],
      [{ moveInDate: await day(t.db, -1) }, 'moveInDate'],
      [{ contactEmail: 'someone@example.test' }, 'root'],
      [{ emailVerifiedAt: '2020-01-01' }, 'root'],
    ] as const;
    for (const [overrides, field] of wrong) {
      expect(errorOf(await book(token, room.number, overrides))).toEqual(invalid(field));
    }
    expect(errorOf(await book(token, room.number, {}, exeRenamedAsJpg())).status).toBe(415);
    await t.db.update(settings).set({ requireDepositSlip: true });
    expect(errorOf(await book(token, room.number)).code).toBe('DEPOSIT_SLIP_REQUIRED');
    expect(await t.db.$count(rateEvents)).toBe(0);
  });

  it('a refusal is an outcome like after a code, with other rooms, and leaves no slip', async () => {
    const token = await byEmail();
    const type = await createRoomType(t.db);
    const taken = await createRoom(t.db, { roomTypeId: type.id });
    await createBooking(t.db, { roomId: taken.id });
    const free = await createRoom(t.db);
    const same = await createRoom(t.db, { roomTypeId: type.id });

    const roomTaken = outcome(await book(token, taken.number, {}, pdf()));
    expect(roomTaken).toMatchObject({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: expect.stringContaining('ห้องนี้'),
    });
    expect(roomTaken.alternatives?.map(({ number }) => number)).toEqual([same.number, free.number]);
    expect(outcome(await book(token, 'X-0')).alternatives).toHaveLength(2);
    expect(await t.db.$count(rateEvents)).toBe(0);

    await mine({ status: 'CANCELLED', cancelledBy: 'BOOKER', cancelledAt: sql`now()` });
    expect(outcome(await book(token, free.number, {}, pdf()))).toEqual({
      outcome: 'BOOKING_COOLDOWN',
      message: expect.any(String),
      retryAfter: expect.any(Number),
    });
    await mine();
    expect(outcome(await book(token, free.number, {}, pdf()))).toEqual({
      outcome: 'ACTIVE_BOOKING_EXISTS',
      message: expect.any(String),
    });
    await client.ok('POST', '/api/admin/blocklist', {
      kind: 'PHONE',
      value: PHONE,
      reason: 'REASON-SENTINEL',
    });
    expect(outcome(await book(token, free.number, {}, pdf()))).toEqual({
      outcome: 'CONTACT_BLOCKED',
      message: 'กรุณาติดต่อหอพัก',
    });
    await noSlipKept();
  });

  it('two at once for the last room: one books, the other is told which rooms are left', async () => {
    const room = await createRoom(t.db);
    const left = await createRoom(t.db);
    const [a, b] = [await byEmail('a@example.test'), await byEmail('b@example.test')];
    const both = await Promise.all([a, b].map((token) => book(token, room.number, {}, pdf())));
    const outcomes = both.map((res) => res.json<{ data: Confirmation }>().data);
    expect(outcomes.map((o) => o.outcome).sort()).toEqual([
      'BOOKING_CREATED',
      'ROOM_NOT_AVAILABLE',
    ]);
    expect(outcomes.flatMap((o) => o.alternatives ?? []).map((r) => r.number)).toEqual([
      left.number,
    ]);
    expect(await t.db.$count(files)).toBe(1);
    expect(await client.stored()).toHaveLength(1);
    await assertInvariants(t.db);
  });

  it('shares the limit of booking requests, and stops before the picture', async () => {
    const token = await byEmail();
    const rooms = [await createRoom(t.db), await createRoom(t.db)];
    const [first, second] = rooms.map(({ number }) => number) as [string, string];
    const request = await requestForm(t.db, first);
    for (let n = 0; n < 2; n += 1) {
      await sendForm(client, '/api/public/booking-requests', request);
    }
    outcome(await book(token, first), 201);
    const res = await book(token, second, {}, await brokenPicture());
    expect(errorOf(res)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });

    const ip = newIp();
    await t.db.update(settings).set({ bookingRequestsPerDay: 1 });
    outcome(await book(await byEmail('a@example.test'), second, {}, undefined, ip), 201);
    const again = await book(await byEmail('b@example.test'), first, {}, undefined, ip);
    expect(outcome(again).outcome).toBe('ROOM_NOT_AVAILABLE');
    const third = await createRoom(t.db);
    const sameIp = await book(await byEmail('b@example.test'), third.number, {}, undefined, ip);
    expect(errorOf(sameIp).status).toBe(429);
  });

  it('a fault deletes the slip and is not counted', async () => {
    const token = await byEmail();
    const room = await createRoom(t.db);
    const res = await withoutInserts(t.db, 'bookings', () => book(token, room.number, {}, pdf()));
    expect(errorOf(res).status).toBe(500);
    await noSlipKept();
    expect(await t.db.$count(rateEvents)).toBe(0);
    outcome(await book(token, room.number, {}, await smallPicture()), 201);
  });
});

it('AC-44: payment details for any booker session, none for a guest', async () => {
  const token = await byLink(await mine());
  const info = async () => (await get('/api/booker/payment-info', token)).json<unknown>();
  expect(await info()).toEqual({ data: { configured: false } });
  await t.db.update(settings).set({ promptpayId: '0812345678' }).where(eq(settings.id, 1));
  expect(await info()).toEqual({
    data: {
      configured: true,
      accountName: null,
      bankName: null,
      accountNumber: null,
      promptpayId: '0812345678',
      qrUrl: null,
    },
  });
  expect((await get('/api/booker/payment-info')).statusCode).toBe(401);
});

it('an expired session is 401', async () => {
  const token = await byEmail();
  await t.db
    .update(bookerSessions)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(bookerSessions.id, hashToken(token)));
  expect((await get('/api/booker/items', token)).statusCode).toBe(401);
});
