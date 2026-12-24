import { connect, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BuildAppOptions } from '../src/app';
import { createFakeCaptcha } from '../src/captcha/fake';
import type { CaptchaVerifier } from '../src/captcha/verifier';
import { errorOf, multipartForm, signIn } from './admin-client';
import { createTestApi, type TestApi } from './auth-client';
import { bookerToken, requestForm } from './booking-client';
import { useTestDb } from './db';
import { createAdmin, createBooking, createRoom, type Room } from './factories';
import { TEST_SITE_URL } from './mail-capture';
import { BOOKER_EMAIL, newIp } from './verification-client';

/** Uploads that stop half way, over real connections: how many there can be, and for how long. */
const t = useTestDb();
const URL = '/api/public/booking-requests';
const PLENTY = { total: 100, perNetwork: 100 };

let api: TestApi | undefined;
let sockets: Socket[] = [];
let room: Room;
beforeEach(async () => {
  room = await createRoom(t.db);
});
afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets = [];
  await api?.app.close();
  api = undefined;
});

async function start(
  uploads: BuildAppOptions['uploads'],
  captcha: CaptchaVerifier = createFakeCaptcha(),
): Promise<TestApi> {
  api = createTestApi(t.db, {}, { captcha, uploads });
  await api.app.listen({ host: '127.0.0.1', port: 0 });
  return api;
}

const readingCount = ({ logs }: TestApi) => logs().split('starting multipart parsing').length - 1;

async function until(isTrue: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await isTrue())) {
    if (Date.now() > deadline) throw new Error('it did not happen in time');
    await sleep(10);
  }
}

interface Stalled {
  url?: string;
  cookie?: string;
  /** Sent instead of a file; then only the first 100 bytes of them. */
  fields?: Record<string, string>;
}

/** Sends the start of an upload and then nothing more. Resolves once the API is reading it. */
async function stall(to: TestApi, ip: string, { url = URL, cookie = '', fields }: Stalled = {}) {
  const before = readingCount(to);
  const { port } = to.app.server.address() as AddressInfo;
  const socket = connect(port, '127.0.0.1');
  sockets.push(socket);
  let answer = '';
  socket.on('data', (data) => (answer += data.toString()));
  socket.on('error', () => undefined);
  const closed = new Promise<string>((resolve) => socket.on('close', () => resolve(answer)));
  const { payload, headers } = multipartForm(
    fields ? { fields } : { file: Buffer.alloc(10_000, 1) },
  );
  socket.write(
    [
      `POST ${url} HTTP/1.1`,
      'Host: api.test',
      `Origin: ${TEST_SITE_URL}`,
      `X-Forwarded-For: ${ip}`,
      'X-Forwarded-Proto: https',
      `Content-Type: ${headers['content-type']}`,
      `Content-Length: ${payload.length}`,
      ...(cookie ? [`Cookie: ${cookie}`] : []),
      '\r\n',
    ].join('\r\n'),
  );
  socket.write(payload.subarray(0, fields ? 100 : 5_000));
  await until(() => readingCount(to) > before);
  return { socket, payload, closed };
}

async function send(to: TestApi, ip: string, overrides: Record<string, string> = {}) {
  const fields = await requestForm(t.db, room.number, {
    contactEmail: `${newIp().split(':')[2]}@example.test`,
    ...overrides,
  });
  const { payload, headers } = multipartForm({ fields });
  return to.request({ method: 'POST', url: URL, body: payload, headers, ip });
}

const BUSY = { status: 503, code: 'SERVER_BUSY', fields: [] };

describe('an upload that stops half way', () => {
  it('is ended after the time limit, and its place can be used again', async () => {
    const to = await start({
      requestTimeoutMs: 400,
      checkIntervalMs: 50,
      guests: { total: 1, perNetwork: 1 },
    });
    const { closed } = await stall(to, newIp());
    expect(errorOf(await send(to, newIp()))).toEqual(BUSY);
    expect(await closed).toMatch(/^HTTP\/1\.1 408 /);
    await until(async () => (await send(to, newIp())).statusCode === 202);
    expect(to.logs()).not.toContain('"level":50'); // no fault of the API
  });

  it('gives its place back when the client goes away', async () => {
    const to = await start({ guests: { total: 1, perNetwork: 1 } });
    const { socket } = await stall(to, newIp());
    expect(errorOf(await send(to, newIp()))).toEqual(BUSY);
    socket.destroy();
    await until(async () => (await send(to, newIp())).statusCode === 202);
  });
});

describe('an upload that sends nothing for a while', () => {
  const guests = { total: 1, perNetwork: 1, idleMs: 200 };

  it('is ended long before the time limit, and its place can be used again', async () => {
    const to = await start({ guests });
    const { closed } = await stall(to, newIp());
    expect(errorOf(await send(to, newIp()))).toEqual(BUSY);
    expect(await closed).toMatch(/^HTTP\/1\.1 408 /);
    await until(async () => (await send(to, newIp())).statusCode === 202);
    expect(to.logs()).not.toContain('"level":50');
  });

  it('is not ended while a little arrives now and then, nor while it is worked on', async () => {
    const captcha = createFakeCaptcha();
    const slowCaptcha: CaptchaVerifier = {
      async verify(...args) {
        await sleep(500);
        await captcha.verify(...args);
      },
    };
    const to = await start({ guests }, slowCaptcha);
    const fields = await requestForm(t.db, room.number);
    const { socket, payload, closed } = await stall(to, newIp(), { fields });
    for (let sent = 100; sent < payload.length; sent += 100) {
      await sleep(80);
      socket.write(payload.subarray(sent, sent + 100));
    }
    socket.on('data', () => socket.end());
    expect(await closed).toMatch(/^HTTP\/1\.1 202 /);
  });
});

describe('uploads of guests at the same time', () => {
  it('are limited per network, and other networks go on', async () => {
    const to = await start({ guests: { total: 100, perNetwork: 2 } });
    await stall(to, '2001:db8:1:1::1');
    await stall(to, '2001:db8:1:1::2');
    const refused = await send(to, '2001:db8:1:1::3');
    expect(errorOf(refused)).toEqual(BUSY);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await send(to, '2001:db8:1:2::1')).statusCode).toBe(202);
  });

  it('are limited in total', async () => {
    const to = await start({ guests: { total: 2, perNetwork: 2 } });
    await stall(to, newIp());
    await stall(to, newIp());
    expect(errorOf(await send(to, newIp()))).toEqual(BUSY);
  });

  it('an answer of any kind gives the place back', async () => {
    const to = await start({ guests: { total: 1, perNetwork: 1 } });
    const ip = newIp();
    expect(errorOf(await send(to, ip, { contactName: ' ' })).status).toBe(400);
    expect(errorOf(await send(to, ip, { turnstileToken: 'bot' })).status).toBe(400);
    const json = await to.request({ method: 'POST', url: URL, body: { a: 1 }, ip });
    expect(json.statusCode).toBe(415);
    const { payload, headers } = multipartForm({ file: Buffer.alloc(5_242_881, 1) });
    const large = await to.request({ method: 'POST', url: URL, body: payload, headers, ip });
    expect(large.statusCode).toBe(413);
    expect((await send(to, ip)).statusCode).toBe(202);
    expect((await send(to, ip)).statusCode).toBe(202);
  });
});

describe('uploads of booker sessions', () => {
  it('have places of their own, and neither they nor guests keep an admin waiting', async () => {
    const one = { total: 1, perNetwork: 1 };
    const to = await start({ guests: one, bookers: one });
    const booking = await createBooking(t.db, { contactEmail: BOOKER_EMAIL });
    const booker = await bookerToken(t.db, { scope: 'EMAIL', email: BOOKER_EMAIL });
    const slipUrl = `/api/booker/bookings/${booking.id}/deposit-slip`;
    const ip = newIp();
    const { payload, headers } = multipartForm({});
    const sendAs = (url: string, who: { booker?: string; session?: string }) =>
      to.request({ method: 'POST', url, body: payload, headers, ip, ...who });

    await stall(to, ip);
    // Without a file: 400 says that it was read.
    expect(errorOf(await sendAs(slipUrl, { booker })).status).toBe(400);
    await stall(to, ip, { url: slipUrl, cookie: `__Host-tr_booker=${booker}` });
    for (const url of [slipUrl, '/api/booker/bookings']) {
      expect(errorOf(await sendAs(url, { booker }))).toEqual(BUSY);
    }
    const session = await signIn(t.db, await createAdmin(t.db));
    const photo = await sendAs('/api/admin/settings/hero-images', { session });
    expect(photo.statusCode).toBe(400);
  });

  it('are also ended after the time limit', async () => {
    const to = await start({
      requestTimeoutMs: 400,
      checkIntervalMs: 50,
      guests: PLENTY,
      bookers: PLENTY,
    });
    const booker = await bookerToken(t.db, { scope: 'EMAIL', email: BOOKER_EMAIL });
    const { closed } = await stall(to, newIp(), {
      url: '/api/booker/bookings',
      cookie: `__Host-tr_booker=${booker}`,
    });
    expect(await closed).toMatch(/^HTTP\/1\.1 408 /);
  });
});
