import { settingsChangesSchema } from '@tew-resident/shared/schemas/settings';
import {
  directVisitSchema,
  visitRequestSchema,
  visitScheduleChangesSchema,
} from '@tew-resident/shared/schemas/visits';
import { addDays } from '@tew-resident/shared/visit-slots';
import type { LightMyRequestResponse } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';

import { files } from '../src/db/schema';
import { errorOf, useAdminApi } from './admin-client';
import { bookerToken, requestForm, sendForm } from './booking-client';
import { useTestDb } from './db';
import { createRoom } from './factories';
import { pdf } from './fixtures/files';
import { BOOKER_EMAIL, newIp } from './verification-client';
import { directVisit, openSchedule, slotOn, visitForm } from './visit-client';

/**
 * How much JSON a route reads before anything is known about it (http/guards.ts). The largest
 * bodies that are valid have every character as `\uXXXX`: 6 bytes, where Thai text has 3.
 */
const t = useTestDb();
const a = useAdminApi(t);
const JSON_TYPE = { 'content-type': 'application/json' };
const KB = 1024;

const TOO_LARGE = { status: 413, code: 'FILE_TOO_LARGE', fields: [] };

const escaped = (body: object): Buffer =>
  Buffer.from(
    JSON.stringify(body).replace(
      /[^\0-\x7f]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ),
  );
const bodyOf = (bytes: number) => Buffer.from(JSON.stringify({ a: 'x'.repeat(bytes - 8) }));

const post = (
  url: string,
  body: Buffer,
  who: { booker?: string; session?: string } = {},
): Promise<LightMyRequestResponse> =>
  a.api.request({ method: 'POST', url, body, headers: JSON_TYPE, ip: newIp(), ...who });

const booker = () => bookerToken(t.db, { scope: 'EMAIL', email: BOOKER_EMAIL });

describe('a body that is too large', () => {
  it.each([
    '/api/public/visit-requests',
    '/api/public/booking-requests',
    '/api/public/verifications/confirm-link',
    '/api/auth/login',
  ])('is refused by %s, for everyone', async (url) => {
    expect(errorOf(await post(url, bodyOf(17 * KB)))).toEqual(TOO_LARGE);
  });

  it('is refused by routes for booker sessions', async () => {
    const res = await post('/api/booker/visits', bodyOf(17 * KB), { booker: await booker() });
    expect(errorOf(res)).toEqual(TOO_LARGE);
  });

  it('is refused by a path that does not exist, and by routes for admins', async () => {
    expect(errorOf(await post('/api/nothing-here', bodyOf(129 * KB)))).toEqual(TOO_LARGE);
    const { session } = a;
    expect(errorOf(await post('/api/admin/floors', bodyOf(129 * KB), { session }))).toEqual(
      TOO_LARGE,
    );
  });
});

describe('the largest valid body still passes', () => {
  let slot: Date;
  let rooms: string[];
  beforeEach(async () => {
    await openSchedule(t.db);
    slot = await slotOn(t.db);
    rooms = [];
    for (let n = 0; n < 5; n += 1) rooms.push((await createRoom(t.db)).number);
  });
  const longest = { contactName: 'ก'.repeat(100), note: 'ข'.repeat(500) };

  it('a request for a viewing, with the longest email and captcha token', async () => {
    const label = 'd'.repeat(61);
    const form = visitForm(slot, rooms, {
      ...longest,
      contactEmail: `${'n'.repeat(64)}@${label}.${label}.${label}.test`.slice(-254),
      turnstileToken: 't'.repeat(2048),
    });
    expect(visitRequestSchema.safeParse(form).success).toBe(true);
    // The captcha is what refuses it: everything was read.
    const res = await post('/api/public/visit-requests', escaped(form));
    expect(errorOf(res)).toMatchObject({ status: 400, code: 'CAPTCHA_FAILED' });
  });

  it('a viewing by a booker session', async () => {
    const form = directVisit(slot, rooms, longest);
    expect(directVisitSchema.safeParse(form).success).toBe(true);
    const res = await post('/api/booker/visits', escaped(form), { booker: await booker() });
    expect(res.statusCode).toBe(201);
  });

  it('the texts of the settings', async () => {
    const body = {
      dormName: 'ก'.repeat(100),
      tagline: 'ก'.repeat(200),
      description: 'ก'.repeat(5000),
      addressLine: 'ก'.repeat(200),
      subdistrict: 'ก'.repeat(100),
      district: 'ก'.repeat(100),
      province: 'ก'.repeat(100),
      mapUrl: `https://maps.example.test/${'m'.repeat(1900)}`,
      depositInstructions: 'ก'.repeat(2000),
      paymentAccountName: 'ก'.repeat(100),
      paymentBankName: 'ก'.repeat(100),
    };
    expect(settingsChangesSchema.safeParse(body).success).toBe(true);
    const res = await a.api.request({
      method: 'PUT',
      url: '/api/admin/settings',
      body: escaped(body),
      headers: JSON_TYPE,
      session: a.session,
    });
    expect(res.statusCode).toBe(200);
  });

  it('a schedule of viewings with 70 ranges and 400 closed days, each with a note', async () => {
    const minutes = (n: number) =>
      `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    const body = {
      visitsEnabled: true,
      slotMinutes: 30,
      hours: Array.from({ length: 70 }, (_, n) => ({
        weekday: n % 7,
        startTime: minutes(480 + 60 * Math.floor(n / 7)),
        endTime: minutes(540 + 60 * Math.floor(n / 7)),
      })),
      closures: Array.from({ length: 400 }, (_, n) => ({
        date: addDays('2027-01-01', n),
        note: 'ก'.repeat(100),
      })),
    };
    expect(visitScheduleChangesSchema.safeParse(body).success).toBe(true);
    const res = await a.api.request({
      method: 'PUT',
      url: '/api/admin/settings/visit-schedule',
      body: escaped(body),
      headers: JSON_TYPE,
      session: a.session,
    });
    expect(res.statusCode).toBe(200);
  });
});

it('does not limit uploads: a slip of 5 MB is kept', async () => {
  const room = await createRoom(t.db);
  const small = pdf();
  const slip = Buffer.concat([small, Buffer.alloc(5_242_880 - small.length, '\n')]);
  const res = await sendForm(
    a,
    '/api/public/booking-requests',
    await requestForm(t.db, room.number),
    slip,
  );
  expect(res.statusCode).toBe(202);
  expect(await t.db.select({ kind: files.kind }).from(files)).toEqual([{ kind: 'DEPOSIT_SLIP' }]);
});
