import { sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';

import { FAKE_CAPTCHA_TOKEN } from '../src/captcha/fake';
import type { Database, Queryable } from '../src/db/client';
import { type BookerGrant, openBookerSession } from '../src/modules/booker/session';
import { type AdminApi, multipartForm } from './admin-client';
import { day } from './domain';
import { jpeg } from './fixtures/files';
import { BOOKER_EMAIL, newIp } from './verification-client';

/** Helpers of the route tests of bookings (T22). */

export const NAME = 'สมชาย ใจดีSENTINEL';
export const PHONE = '0812345678';

type Fields = Record<string, string | undefined>;
const defined = (fields: Fields) =>
  Object.fromEntries(
    Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

/** The fields of a booking by an EMAIL session. `undefined` leaves one out. */
export async function directForm(db: Queryable, roomNumber: string, overrides: Fields = {}) {
  return defined({
    roomNumber,
    moveInDate: await day(db, 1),
    contactName: NAME,
    contactPhone: '081-234 5678',
    consent: 'true',
    ...overrides,
  });
}

/** The fields of POST /api/public/booking-requests. */
export const requestForm = (db: Queryable, roomNumber: string, overrides: Fields = {}) =>
  directForm(db, roomNumber, {
    contactEmail: BOOKER_EMAIL,
    turnstileToken: FAKE_CAPTCHA_TOKEN,
    ...overrides,
  });

interface Sender {
  ip?: string;
  booker?: string;
  session?: string;
}

/** Sends a form with an optional file, each time from a new address unless given. */
export function sendForm(
  { api }: AdminApi,
  url: string,
  fields: Record<string, string>,
  file?: Buffer,
  { ip = newIp(), ...who }: Sender = {},
): Promise<LightMyRequestResponse> {
  const { payload, headers } = multipartForm({ fields, file });
  return api.request({ method: 'POST', url, body: payload, headers, ip, ...who });
}

export const bookerToken = async (db: Database, grant: BookerGrant): Promise<string> =>
  (await db.transaction((tx) => openBookerSession(tx, grant))).token;

export const smallPicture = () => jpeg({ width: 200, height: 100 });

/** Its header is fine, so it is found out only by decoding it. */
export async function brokenPicture(): Promise<Buffer> {
  const whole = await jpeg({ width: 400, height: 300 });
  return whole.subarray(0, Math.floor(whole.length / 2));
}

/** While `run` runs, no row can be added to `table`. */
export async function withoutInserts<T>(
  db: Database,
  table: 'email_verifications' | 'bookings',
  run: () => Promise<T>,
): Promise<T> {
  const name = sql.identifier(table);
  await db.execute(sql`ALTER TABLE ${name} ADD CONSTRAINT test_refuse CHECK (false) NOT VALID`);
  try {
    return await run();
  } finally {
    await db.execute(sql`ALTER TABLE ${name} DROP CONSTRAINT test_refuse`);
  }
}

/** Today in Bangkok plus one year and `days`, by the calendar. */
export async function yearFromToday(db: Queryable, days = 0): Promise<string> {
  const { rows } = await db.execute<{ day: string }>(
    sql`SELECT to_char((now() AT TIME ZONE 'Asia/Bangkok')::date + interval '1 year'
      + make_interval(days => ${days}), 'YYYY-MM-DD') AS day`,
  );
  return rows[0]?.day ?? '';
}
