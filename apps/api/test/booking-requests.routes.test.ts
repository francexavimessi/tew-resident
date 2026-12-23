import type {
  Confirmation,
  VerificationRequested,
} from '@tew-resident/shared/schemas/verification';
import { sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  bookings,
  emailVerifications,
  files,
  outboxEvents,
  rateEvents,
  settings,
} from '../src/db/schema';
import { blockContact } from '../src/modules/contacts/blocklist.service';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import {
  bookerToken,
  brokenPicture,
  NAME,
  PHONE,
  requestForm,
  sendForm,
  smallPicture,
  withoutInserts,
  yearFromToday,
} from './booking-client';
import { useTestDb } from './db';
import { bookingRow, day, roomStatus } from './domain';
import { createBooking, createRoom, createTenancy, createUser, type Room } from './factories';
import { exeRenamedAsJpg, jpegOfSize, pdf, svg } from './fixtures/files';
import { codeIn, createTestNotifications } from './mail-capture';
import { queriesOf } from './query-log';
import { BOOKER_EMAIL, newIp } from './verification-client';

const t = useTestDb();
const client = useAdminApi(t);
const URL = '/api/public/booking-requests';

let room: Room;
beforeEach(async () => {
  room = await createRoom(t.db);
});

const send = async (
  overrides: Record<string, string | undefined> = {},
  file?: Buffer,
  who?: Parameters<typeof sendForm>[4],
) => sendForm(client, URL, await requestForm(t.db, room.number, overrides), file, who);
const dataOf = (res: LightMyRequestResponse) => {
  expect(res.statusCode, res.body).toBe(202);
  return res.json<{ data: VerificationRequested }>().data;
};
async function nothingKept() {
  expect(await t.db.$count(emailVerifications)).toBe(0);
  expect(await t.db.$count(outboxEvents)).toBe(0);
  expect(await t.db.$count(files)).toBe(0);
  expect(await client.stored()).toEqual([]);
}

/** Reads the emailed code and confirms with it. */
async function confirm({ verificationId }: VerificationRequested, email = BOOKER_EMAIL) {
  const n = createTestNotifications(t.db);
  await n.runOnce();
  const res = await client.api.request({
    method: 'POST',
    url: `/api/public/verifications/${verificationId}/confirm`,
    body: { code: codeIn(n.mail.to(email).at(-1)) },
  });
  return { res, result: res.json<{ data: Confirmation }>().data };
}

describe('AC-9: from the form to the booking', () => {
  it('waits for the email, then books with the slip and opens a session', async () => {
    const requested = await send({ contactEmail: ' PII-Sentinel@Example.test ' }, pdf());
    expect(requested.headers['cache-control']).toBe('no-store');
    expect(requested.cookies).toEqual([]);
    const data = dataOf(requested);
    expect(data).toEqual({
      verificationId: expect.any(String),
      maskedEmail: 'pi***@example.test',
      resendAvailableAt: expect.any(String),
    });
    expect(await roomStatus(t.db, room.id)).toBe('AVAILABLE');
    expect(await t.db.$count(bookings)).toBe(0);
    const [slip] = await t.db.select().from(files);
    expect(await t.db.select().from(emailVerifications)).toMatchObject([
      {
        purpose: 'BOOKING',
        email: BOOKER_EMAIL,
        depositSlipFileId: slip?.id,
        payload: { roomId: room.id, contactName: NAME, contactPhone: PHONE },
      },
    ]);

    const { res, result } = await confirm(data);
    expect(result).toEqual({ outcome: 'BOOKING_CREATED', bookingId: expect.any(String) });
    expect(res.cookies).toMatchObject([{ name: '__Host-tr_booker' }]);
    expect(await bookingRow(t.db, result.bookingId ?? '')).toMatchObject({
      status: 'PENDING',
      source: 'WEB',
      depositSlipFileId: slip?.id,
    });
    expect(await roomStatus(t.db, room.id)).toBe('RESERVED');
  });

  it('finds the room in any letter case, also one whose hold has ended unswept', async () => {
    await createBooking(t.db, { roomId: room.id, holdExpiresAt: sql`now() - interval '1 minute'` });
    dataOf(await send({ roomNumber: ` ${room.number.toLowerCase()} ` }));
  });

  it('says at once when the room is taken, closed or unknown, and counts nothing', async () => {
    const reserved = await createRoom(t.db);
    await createBooking(t.db, { roomId: reserved.id });
    const lived = await createRoom(t.db);
    await createTenancy(t.db, { roomId: lived.id });
    const closed = await createRoom(t.db, { isUnderMaintenance: true });
    const archived = await createRoom(t.db, { archivedAt: new Date() });
    for (const number of [reserved, lived, closed, archived].map((r) => r.number).concat('X-0')) {
      const res = await send({ roomNumber: number }, await brokenPicture());
      expect(errorOf(res)).toEqual({ status: 409, code: 'ROOM_NOT_AVAILABLE', fields: [] });
    }
    expect(await t.db.$count(rateEvents)).toBe(0);
    await nothingKept();
  });
});

describe('the form', () => {
  it.each([
    ['roomNumber', '../1'],
    ['roomNumber', undefined],
    ['moveInDate', '05/01/2570'],
    ['moveInDate', undefined],
    ['contactName', '  '],
    ['contactName', 'ก\u0000ข'],
    ['contactPhone', '+66812345678'],
    ['contactEmail', 'a@b'],
    ['consent', undefined],
    ['consent', 'false'],
  ])('%s %j is 400 with that field, before the captcha', async (field, value) => {
    expect(errorOf(await send({ [field]: value }))).toEqual(invalid(field));
    expect(client.captcha.calls).toEqual([]);
    await nothingKept();
  });

  it('a field it does not know is refused, a slip id above all', async () => {
    expect(errorOf(await send({ depositSlipFileId: room.id }))).toEqual(invalid('root'));
  });

  it('is multipart: anything else is 415', async () => {
    const fields = await requestForm(t.db, room.number);
    const json = await client.api.request({ method: 'POST', url: URL, body: fields });
    expect(errorOf(json).status).toBe(415);
    const none = await client.api.request({ method: 'POST', url: URL });
    expect(errorOf(none).status).toBe(415);
  });

  it('the day to move in is from today to one year ahead', async () => {
    expect(errorOf(await send({ moveInDate: await day(t.db, -1) }))).toEqual(invalid('moveInDate'));
    const late = await send({ moveInDate: await yearFromToday(t.db, 1) });
    expect(errorOf(late)).toEqual(invalid('moveInDate'));
    expect(late.body).toContain('1 ปี');
    const buddhist = await send({ moveInDate: '2570-01-15' });
    expect(buddhist.body).toContain('ค.ศ.');
    await nothingKept();
    dataOf(await send({ moveInDate: await yearFromToday(t.db) }));
    dataOf(await send({ moveInDate: await day(t.db) }));
  });
});

describe('AC-50: the captcha', () => {
  it('comes before the room, the limits and the picture', async () => {
    for (const turnstileToken of [undefined, '', 'bot', 'x'.repeat(3000)]) {
      const res = await send({ turnstileToken, roomNumber: 'X-0' }, await brokenPicture());
      expect(errorOf(res)).toMatchObject({ status: 400, code: 'CAPTCHA_FAILED' });
    }
    client.captcha.goDown();
    expect(errorOf(await send())).toMatchObject({ status: 503, code: 'CAPTCHA_UNAVAILABLE' });
    expect(await t.db.$count(rateEvents)).toBe(0);
    await nothingKept();
  });

  it('gets the address of the visitor and the action of this form', async () => {
    await send({}, undefined, { ip: '198.51.100.7' });
    expect(client.captcha.calls).toMatchObject([{ ip: '198.51.100.7', action: 'booking' }]);
  });
});

describe('the deposit slip', () => {
  const required = () => t.db.update(settings).set({ requireDepositSlip: true });

  it('AC-52: is required only while the dorm says so; an empty file is none', async () => {
    dataOf(await send({}, Buffer.alloc(0)));
    expect(await t.db.$count(files)).toBe(0);
    await required();
    for (const file of [undefined, Buffer.alloc(0)]) {
      const res = await send({}, file);
      expect(errorOf(res)).toMatchObject({ status: 400, code: 'DEPOSIT_SLIP_REQUIRED' });
    }
    dataOf(await send({}, await smallPicture()));
  });

  it('AC-22: neither an exe nor an SVG is accepted, whatever its name; nothing is counted', async () => {
    for (const file of [exeRenamedAsJpg(), svg()]) {
      expect(errorOf(await send({}, file))).toMatchObject({
        status: 415,
        code: 'UNSUPPORTED_FILE_TYPE',
      });
    }
    expect(client.captcha.calls).toEqual([]);
    expect(await t.db.$count(rateEvents)).toBe(0);
    await nothingKept();
  });

  it('AC-22: 5,242,880 bytes pass and one more is 413', async () => {
    expect(errorOf(await send({}, await jpegOfSize(5_242_881)))).toMatchObject({
      status: 413,
      code: 'FILE_TOO_LARGE',
    });
    await nothingKept();
    dataOf(await send({}, await jpegOfSize(5_242_880)));
  });

  it('a picture that turns out broken counts as a request, since it cost work', async () => {
    expect(errorOf(await send({}, await brokenPicture())).status).toBe(415);
    await nothingKept();
    const kinds = (await t.db.select({ kind: rateEvents.kind }).from(rateEvents)).map(
      (e) => e.kind,
    );
    expect(kinds.sort()).toEqual(['BOOKING_REQUEST', 'BOOKING_REQUEST', 'CODE_SENT']);
  });

  it('is deleted when the request cannot be stored, which does not count then', async () => {
    const res = await withoutInserts(t.db, 'email_verifications', () => send({}, pdf()));
    expect(errorOf(res)).toMatchObject({ status: 500, code: 'INTERNAL' });
    expect(await t.db.$count(rateEvents)).toBe(0);
    await nothingKept();
    dataOf(await send({}, pdf()));
  });

  it('can be opened by an admin only until the booking is made', async () => {
    const data = dataOf(await send({}, pdf()));
    const [slip] = await t.db.select().from(files);
    const status = async (who: { session?: string; booker?: string }) =>
      (await client.api.request({ method: 'GET', url: `/api/files/${slip?.id}`, ...who }))
        .statusCode;
    const booker = await bookerToken(t.db, { scope: 'EMAIL', email: BOOKER_EMAIL });
    expect(await status({ booker })).toBe(404);
    expect(await status({ session: client.session })).toBe(200);
    await confirm(data);
    expect(await status({ booker })).toBe(200);
  });
});

describe('AC-51: three requests a day', () => {
  it('the 4th of an email, and of an address, is 429 before its picture is processed', async () => {
    for (let n = 0; n < 3; n += 1) dataOf(await send());
    const byEmail = await send({}, await brokenPicture());
    expect(errorOf(byEmail)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(Number(byEmail.headers['retry-after'])).toBeGreaterThan(0);

    const ip = newIp();
    for (let n = 0; n < 3; n += 1) {
      dataOf(await send({ contactEmail: `other${n}@example.test` }, undefined, { ip }));
    }
    const byAddress = await send({ contactEmail: 'x@example.test' }, await brokenPicture(), { ip });
    expect(errorOf(byAddress).status).toBe(429);
    expect(await t.db.$count(files)).toBe(0);
  });

  it('parallel requests with pictures cannot slip past the limit together', async () => {
    const file = await smallPicture();
    const all = await Promise.all(Array.from({ length: 5 }, () => send({}, file)));
    expect(all.map((res) => res.statusCode).sort()).toEqual([202, 202, 202, 429, 429]);
    expect(await t.db.$count(files)).toBe(3);
    expect(await client.stored()).toHaveLength(3);
  });
});

it('R16: blocked, already booked, cooling down and unknown emails look the same', async () => {
  const emails = {
    unknown: 'aa-unknown@example.test',
    booked: 'aa-booked@example.test',
    blocked: 'aa-blocked@example.test',
    waiting: 'aa-waiting@example.test',
  };
  await createBooking(t.db, { contactEmail: emails.booked });
  await createBooking(t.db, {
    contactEmail: emails.waiting,
    status: 'CANCELLED',
    cancelledBy: 'BOOKER',
    cancelledAt: sql`now()`,
  });
  await blockContact(t.db, client.admin.id, { kind: 'EMAIL', value: emails.blocked, reason: 'ก' });

  for (const file of [undefined, pdf()]) {
    const answers = [];
    for (const contactEmail of Object.values(emails)) {
      const form = await requestForm(t.db, room.number, { contactEmail });
      const ip = newIp();
      const { result: res, queries } = await queriesOf(() =>
        sendForm(client, URL, form, file, { ip }),
      );
      const { verificationId, resendAvailableAt, ...rest } = dataOf(res);
      expect([verificationId, resendAvailableAt]).toEqual([expect.any(String), expect.any(String)]);
      const headers = Object.entries(res.headers).filter(
        ([name]) => !['x-request-id', 'date'].includes(name),
      );
      answers.push({ rest, headers, queries, cookies: res.cookies });
    }
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  }
  // The difference shows only to whoever reads the email.
  const contactEmail = 'aa-blocked-too@example.test';
  await blockContact(t.db, client.admin.id, { kind: 'EMAIL', value: contactEmail, reason: 'ก' });
  const requested = dataOf(await send({ contactEmail }));
  expect((await confirm(requested, contactEmail)).result).toEqual({
    outcome: 'CONTACT_BLOCKED',
    message: 'กรุณาติดต่อหอพัก',
  });
});

it('AC-8: is the same with the cookie of an account', async () => {
  const resident = await createUser(t.db);
  for (const session of [client.session, await signIn(t.db, resident)]) {
    dataOf(
      await send({ contactEmail: `${session.slice(0, 5)}@example.test` }, undefined, { session }),
    );
  }
  const rows = await t.db.select().from(emailVerifications);
  expect(JSON.stringify(rows)).not.toContain(resident.email);
});

it('writes nothing about the person to the log', async () => {
  await send({}, pdf());
  await withoutInserts(t.db, 'email_verifications', () => send({}, pdf()));
  await send({ contactPhone: '99' });
  expect(client.api.logs()).toContain('request failed');
  expect(client.api.logs()).not.toMatch(/sentinel/i);
  expect(client.api.logs()).not.toContain(PHONE);
});
