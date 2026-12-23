import type {
  AdminBookingDetail,
  AdminBookingsPage,
  CheckedInResult,
} from '@tew-resident/shared/schemas/admin-bookings';
import type { Me } from '@tew-resident/shared/schemas/auth';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  blocklistEntries,
  bookings,
  notificationDeliveries,
  outboxEvents,
  users,
} from '../src/db/schema';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { NAME, PHONE, yearFromToday } from './booking-client';
import { useTestDb } from './db';
import { audits, bookingRow, day, events, roomStatus } from './domain';
import {
  createBooking,
  createFile,
  createOutboxEvent,
  createRoom,
  createUser,
  createVisit,
} from './factories';
import { assertInvariants } from './invariants';
import { createTestNotifications, tokenIn } from './mail-capture';
import { queriesOf } from './query-log';
import { BOOKER_EMAIL } from './verification-client';

const t = useTestDb();
const client = useAdminApi(t);
const URL = '/api/admin/bookings';
const UNKNOWN = '11111111-1111-4111-8111-111111111111';

const list = (query = '') => client.ok<AdminBookingsPage>('GET', `${URL}${query}`);
const detail = (id: string) => client.ok<AdminBookingDetail>('GET', `${URL}/${id}`);
const act = (id: string, action: string, body?: object) =>
  client.send('POST', `${URL}/${id}/${action}`, body);
const ago = (minutes: number) => sql`now() - make_interval(mins => ${minutes})`;

describe('GET /api/admin/bookings', () => {
  it('is a page, newest first and always in the same order, with the total', async () => {
    // All of one moment: only the id decides.
    const createdAt = new Date('2026-12-01T00:00:00Z');
    const made: string[] = [];
    for (let n = 0; n < 5; n += 1) made.push((await createBooking(t.db, { createdAt })).id);
    const newest = await createBooking(t.db);
    const pages = [1, 2, 3, 4].map((page) => list(`?page=${page}&pageSize=2`));
    const seen = (await Promise.all(pages)).map((page) => {
      expect(page).toMatchObject({ pageSize: 2, total: 6 });
      return page.items.map(({ id }) => id);
    });
    expect(seen.map((ids) => ids.length)).toEqual([2, 2, 2, 0]);
    expect(seen.flat()).toEqual([newest.id, ...made.sort().reverse()]);
  });

  it('has these fields', async () => {
    const booking = await createBooking(t.db, { contactName: NAME, contactPhone: PHONE });
    expect((await list()).items).toEqual([
      {
        id: booking.id,
        roomNumber: expect.stringMatching(/^R\d+$/),
        status: 'PENDING',
        source: 'WEB',
        moveInDate: '2027-01-15',
        contact: { name: NAME, email: booking.contactEmail, phone: PHONE },
        rentSatang: 450_000,
        depositSatang: 900_000,
        holdExpiresAt: booking.holdExpiresAt?.toISOString(),
        hasDepositSlip: false,
        createdAt: booking.createdAt.toISOString(),
      },
    ]);
  });

  it('filters by status and source; a hold that is over counts as EXPIRED', async () => {
    const live = await createBooking(t.db);
    const over = await createBooking(t.db, { holdExpiresAt: ago(1), createdAt: ago(1) });
    const swept = await createBooking(t.db, { status: 'EXPIRED', createdAt: ago(2) });
    const byAdmin = await createBooking(t.db, {
      status: 'APPROVED',
      source: 'ADMIN',
      createdByAdminId: client.admin.id,
      createdAt: ago(3),
    });
    const ids = async (query: string) => {
      const page = await list(query);
      expect(page.total).toBe(page.items.length);
      return page.items.map(({ id }) => id);
    };
    expect(await ids('?status=PENDING')).toEqual([live.id]);
    expect(await ids('?status=EXPIRED')).toEqual([over.id, swept.id]);
    expect(await ids('?source=ADMIN')).toEqual([byAdmin.id]);
    expect(await ids('?status=PENDING&source=ADMIN')).toEqual([]);
    expect(await ids('?status=&source=')).toHaveLength(4);
    expect(await detail(over.id)).toMatchObject({
      status: 'EXPIRED',
      holdExpiresAt: null,
      expiredAt: over.holdExpiresAt?.toISOString(),
    });
    expect((await bookingRow(t.db, over.id)).status).toBe('PENDING');
  });

  it.each([
    ['status=LOST', 'status'],
    ['status=PENDING&status=EXPIRED', 'status'],
    ['source=web', 'source'],
    ['pageSize=101', 'pageSize'],
    ['page=0', 'page'],
  ])('?%s is 400', async (query, field) => {
    expect(errorOf(await client.send('GET', `${URL}?${query}`))).toEqual(invalid(field));
  });

  it('takes as many queries for a full page as for one booking', async () => {
    const count = async () => (await queriesOf(() => list('?pageSize=100'))).queries.length;
    await createBooking(t.db);
    const few = await count();
    for (let n = 0; n < 6; n += 1) await createBooking(t.db);
    expect(await count()).toBe(few);
  });
});

describe('GET /api/admin/bookings/:id', () => {
  it('AC-53: has the history and the blocks of the email and of the phone', async () => {
    const contact = { contactEmail: BOOKER_EMAIL, contactPhone: PHONE };
    const booking = await createBooking(t.db, contact);
    await createBooking(t.db, { ...contact, status: 'EXPIRED' });
    await createBooking(t.db, {
      contactEmail: BOOKER_EMAIL.toUpperCase(),
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
    });
    await createBooking(t.db, { contactPhone: PHONE, status: 'REJECTED', rejectReason: 'ก' });
    await createVisit(t.db, { contactPhone: PHONE, status: 'NO_SHOW' });
    const none = { bookings: 0, cancelledByBooker: 0, expired: 0, rejected: 0, noShows: 0 };
    expect((await detail(booking.id)).standing).toEqual({
      history: {
        email: { ...none, bookings: 3, cancelledByBooker: 1, expired: 1 },
        phone: { ...none, bookings: 3, expired: 1, rejected: 1, noShows: 1 },
      },
      blocks: { email: null, phone: null },
    });

    const block = { kind: 'PHONE', value: '081-234-5678', reason: 'ไม่มา' };
    const { id } = await client.ok<{ id: string }>('POST', '/api/admin/blocklist', block);
    expect((await detail(booking.id)).standing.blocks).toEqual({
      email: null,
      phone: { id, reason: 'ไม่มา', createdAt: expect.any(String) },
    });
    await client.ok('POST', `/api/admin/blocklist/${id}/unblock`, { reason: 'พอแล้ว' });
    expect((await detail(booking.id)).standing.blocks.phone).toBeNull();
  });

  it('R14: tells how the latest email to the booker went, and nothing from inside', async () => {
    const booking = await createBooking(t.db);
    expect((await detail(booking.id)).bookerEmail).toBeNull();
    const about = { entity: 'booking', entityId: booking.id };
    const first = await createOutboxEvent(t.db, { ...about, type: 'BOOKING_CREATED' });
    await t.db.insert(notificationDeliveries).values([
      { eventId: first.id, channel: 'email-booker', status: 'SENT' },
      { eventId: first.id, channel: 'email-admin', status: 'FAILED' },
    ]);
    expect((await detail(booking.id)).bookerEmail).toEqual({
      type: 'BOOKING_CREATED',
      status: 'SENT',
      at: expect.any(String),
    });
    // For admins only, so no news about the booker's email.
    await createOutboxEvent(t.db, { ...about, type: 'DEPOSIT_SLIP_UPLOADED' });
    expect((await detail(booking.id)).bookerEmail?.type).toBe('BOOKING_CREATED');
    // Recorded, but the dispatcher has not come to it.
    const next = await createOutboxEvent(t.db, { ...about, type: 'BOOKING_APPROVED' });
    expect((await detail(booking.id)).bookerEmail).toMatchObject({
      type: 'BOOKING_APPROVED',
      status: 'PENDING',
    });
    await t.db.insert(notificationDeliveries).values({
      eventId: next.id,
      channel: 'email-booker',
      status: 'FAILED',
      lastError: 'SMTP-SENTINEL',
    });
    const res = await client.send('GET', `${URL}/${booking.id}`);
    expect(res.json()).toMatchObject({
      data: { bookerEmail: { type: 'BOOKING_APPROVED', status: 'FAILED' } },
    });
    expect(res.body).not.toMatch(/SENTINEL|lastError|attempts/);
  });

  it('has the slip, the note, who made and decided it, and the tenancy', async () => {
    const slip = await createFile(t.db, {
      kind: 'DEPOSIT_SLIP',
      mime: 'application/pdf',
      variants: ['file.pdf'],
    });
    const other = await createUser(t.db, { role: 'ADMIN', fullName: 'ผู้ดูแลสอง' });
    const booking = await createBooking(t.db, {
      source: 'ADMIN',
      status: 'APPROVED',
      createdByAdminId: client.admin.id,
      decidedBy: other.id,
      decidedAt: ago(1),
      consentAt: null,
      emailVerifiedAt: null,
      adminNote: 'โทรมาจอง',
      depositSlipFileId: slip.id,
    });
    expect(await detail(booking.id)).toMatchObject({
      depositSlip: { url: `/api/files/${slip.id}`, isPdf: true },
      hasDepositSlip: true,
      adminNote: 'โทรมาจอง',
      createdBy: { id: client.admin.id, fullName: client.admin.fullName },
      decidedBy: { id: other.id, fullName: 'ผู้ดูแลสอง' },
      decidedAt: expect.any(String),
      consentAt: null,
      emailVerifiedAt: null,
      tenancyId: null,
    });
  });

  it('an unknown or malformed id is 404', async () => {
    for (const id of [UNKNOWN, 'x', '%00', `${UNKNOWN}0`]) {
      expect((await client.send('GET', `${URL}/${id}`)).statusCode).toBe(404);
      expect((await act(id, 'approve')).statusCode).toBe(404);
    }
  });
});

describe('POST /api/admin/bookings (AC-49)', () => {
  const body = async (overrides: object = {}) => ({
    roomNumber: (await createRoom(t.db)).number,
    moveInDate: await day(t.db, 1),
    contactName: NAME,
    contactEmail: BOOKER_EMAIL,
    contactPhone: PHONE,
    ...overrides,
  });

  it('books for a customer without a verified email, and records which admin did', async () => {
    const created = await client.send('POST', URL, await body({ adminNote: ' โทรมาจอง ' }));
    expect(created.statusCode).toBe(201);
    const { data } = created.json<{ data: AdminBookingDetail }>();
    expect(data).toMatchObject({
      status: 'PENDING',
      source: 'ADMIN',
      adminNote: 'โทรมาจอง',
      createdBy: { id: client.admin.id },
      consentAt: null,
      bookerEmail: { type: 'BOOKING_CREATED', status: 'PENDING' },
    });
    expect(await audits(t.db, data.id)).toMatchObject([
      { action: 'BOOKING_CREATED', actorKind: 'ADMIN', actorUserId: client.admin.id },
    ]);
    const n = createTestNotifications(t.db);
    await n.runOnce();
    expect(tokenIn(n.mail.to(BOOKER_EMAIL).at(-1))).toBeTruthy();
    expect(client.api.logs()).not.toMatch(/sentinel/i);
  });

  it('refuses a wrong form, a taken room and an email with a booking', async () => {
    const wrong = [
      [{ contactEmail: undefined }, 'contactEmail'],
      [{ contactPhone: '1' }, 'contactPhone'],
      [{ moveInDate: await yearFromToday(t.db, 1) }, 'moveInDate'],
      [{ moveInDate: await day(t.db, -1) }, 'moveInDate'],
      [{ roomNumber: 101 }, 'roomNumber'],
      [{ confirmBlocked: 'yes' }, 'confirmBlocked'],
      [{ source: 'WEB' }, 'root'],
      [{ depositSlipFileId: UNKNOWN }, 'root'],
    ] as const;
    for (const [overrides, field] of wrong) {
      expect(errorOf(await client.send('POST', URL, await body(overrides)))).toEqual(
        invalid(field),
      );
    }
    for (const roomNumber of [(await createRoom(t.db, { isUnderMaintenance: true })).number, 'X']) {
      expect(errorOf(await client.send('POST', URL, await body({ roomNumber })))).toMatchObject({
        status: 409,
        code: 'ROOM_NOT_AVAILABLE',
      });
    }
    await createBooking(t.db, { contactEmail: BOOKER_EMAIL });
    expect(errorOf(await client.send('POST', URL, await body())).code).toBe(
      'ACTIVE_BOOKING_EXISTS',
    );
    expect(await t.db.$count(bookings)).toBe(1);
  });

  it('a blocked contact has to be confirmed', async () => {
    await client.ok('POST', '/api/admin/blocklist', {
      kind: 'EMAIL',
      value: BOOKER_EMAIL,
      reason: 'ก',
    });
    const res = await client.send('POST', URL, await body());
    expect(errorOf(res)).toEqual({ status: 409, code: 'CONTACT_BLOCKED', fields: [] });
    // Written for the admin, not "please contact the dorm".
    expect(res.body).toContain('ถูกบล็อก');
    const confirmed = await client.send('POST', URL, await body({ confirmBlocked: true }));
    expect(confirmed.statusCode).toBe(201);
    const { id } = confirmed.json<{ data: { id: string } }>().data;
    expect(await audits(t.db, id)).toMatchObject([{ data: { confirmedBlocked: true } }]);
  });

  it('is JSON only', async () => {
    const send = (contentType: string, payload: string) =>
      client.api.request({
        method: 'POST',
        url: URL,
        body: Buffer.from(payload),
        headers: { 'content-type': contentType },
        session: client.session,
      });
    expect(errorOf(await send('application/xml', '<a/>')).status).toBe(415);
    expect(errorOf(await send('application/json', '{')).status).toBe(400);
    expect(errorOf(await send('application/json', '[]')).status).toBe(400);
    expect(errorOf(await send('text/plain', 'x')).status).toBe(400);
    expect(errorOf(await send('multipart/form-data; boundary=x', '--x--\r\n')).status).toBe(400);
  });
});

describe('what the admin decides (AC-13)', () => {
  it('approves, then cancels with a reason', async () => {
    const booking = await createBooking(t.db);
    const approved = await act(booking.id, 'approve');
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      data: { id: booking.id, status: 'APPROVED', decidedBy: { id: client.admin.id } },
    });
    expect(errorOf(await act(booking.id, 'approve')).code).toBe('INVALID_TRANSITION');
    expect(errorOf(await act(booking.id, 'reject', { reason: 'ก' })).code).toBe(
      'INVALID_TRANSITION',
    );
    expect(errorOf(await act(booking.id, 'cancel', {}))).toEqual(invalid('reason'));
    expect((await act(booking.id, 'cancel', { reason: 'ไม่มาตามนัด' })).json()).toMatchObject({
      data: { status: 'CANCELLED', cancelReason: 'ไม่มาตามนัด', cancelledBy: 'ADMIN' },
    });
    expect(await roomStatus(t.db, booking.roomId)).toBe('AVAILABLE');
    expect(await events(t.db, booking.id)).toEqual([
      'BOOKING_APPROVED',
      'BOOKING_CANCELLED_BY_ADMIN',
    ]);
  });

  it('rejects with a reason, and cannot approve once the hold is over', async () => {
    const booking = await createBooking(t.db);
    for (const body of [undefined, {}, { reason: '  ' }, { reason: 'ก'.repeat(501) }]) {
      expect(errorOf(await act(booking.id, 'reject', body)).status).toBe(400);
    }
    expect(errorOf(await act(booking.id, 'reject', { reason: 'ก', status: 'X' }))).toEqual(
      invalid('root'),
    );
    expect((await act(booking.id, 'reject', { reason: 'ห้องไม่พร้อม' })).json()).toMatchObject({
      data: { status: 'REJECTED', rejectReason: 'ห้องไม่พร้อม' },
    });
    const late = await createBooking(t.db, { holdExpiresAt: ago(1) });
    expect(errorOf(await act(late.id, 'approve'))).toMatchObject({
      status: 409,
      code: 'HOLD_EXPIRED',
    });
  });
});

describe('POST /api/admin/bookings/:id/check-in (AC-15)', () => {
  const readings = { startWaterReading: 12, startElectricReading: 345 };

  it('makes a resident with an account and emails the link for the password', async () => {
    const booking = await createBooking(t.db, { status: 'APPROVED', contactEmail: BOOKER_EMAIL });
    const startDate = await day(t.db);
    expect(errorOf(await act(booking.id, 'check-in', { startDate }))).toEqual(
      invalid('startWaterReading', 'startElectricReading'),
    );
    const res = await act(booking.id, 'check-in', { startDate, ...readings });
    expect(res.statusCode, res.body).toBe(200);
    const { data } = res.json<{ data: CheckedInResult }>();
    expect(data).toEqual({
      tenancyId: expect.any(String),
      userId: expect.any(String),
      account: 'CREATED',
    });
    expect(await detail(booking.id)).toMatchObject({
      status: 'CHECKED_IN',
      tenancyId: data.tenancyId,
    });
    expect(await roomStatus(t.db, booking.roomId)).toBe('OCCUPIED');
    const [user] = await t.db.select().from(users).where(eq(users.id, data.userId));
    expect(user).toMatchObject({ role: 'RESIDENT', email: BOOKER_EMAIL });
    const n = createTestNotifications(t.db);
    await n.runOnce();
    expect(tokenIn(n.mail.to(BOOKER_EMAIL).at(-1))).toBeTruthy();
    await assertInvariants(t.db);
  });

  it('says when the email had an account, and refuses that of an admin', async () => {
    const resident = await createUser(t.db);
    const booking = await createBooking(t.db, {
      status: 'APPROVED',
      contactEmail: resident.email,
    });
    const body = { startDate: await day(t.db), ...readings };
    expect((await act(booking.id, 'check-in', body)).json()).toMatchObject({
      data: { account: 'EXISTING', userId: resident.id },
    });
    const me = await client.api.request({
      method: 'GET',
      url: '/api/auth/me',
      session: await signIn(t.db, resident),
    });
    expect(me.json<{ data: Me }>().data.isCurrentResident).toBe(true);

    const own = await createBooking(t.db, {
      status: 'APPROVED',
      contactEmail: client.admin.email,
    });
    expect(errorOf(await act(own.id, 'check-in', body)).code).toBe('EMAIL_IS_ADMIN');
    const pending = await createBooking(t.db);
    expect(errorOf(await act(pending.id, 'check-in', body)).code).toBe('INVALID_TRANSITION');
  });
});

it('nothing of this is stored by reading', async () => {
  const booking = await createBooking(t.db);
  await list();
  await detail(booking.id);
  expect(await t.db.$count(outboxEvents)).toBe(0);
  expect(await t.db.$count(blocklistEntries)).toBe(0);
  expect(await client.audit()).toEqual([]);
});
