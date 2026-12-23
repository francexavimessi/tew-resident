import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTurnstile, TURNSTILE_TIMEOUT_MS } from '../src/captcha/turnstile';
import { DomainError } from '../src/http/errors';
import { createLogger } from '../src/log';

/** A stand-in for Cloudflare on this machine. */
const SECRET = '0x-made-up-secret';
const TOKEN = 'made-up-token';
const GOOD = {
  success: true,
  hostname: 'dorm.example.test',
  action: 'lookup',
  challenge_ts: '2026-12-23T00:00:00.000Z',
  'error-codes': [],
};

let server: Server;
let url: string;
let answer: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
let logs: string;

const reply = (body: unknown, status = 200) => {
  answer = (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
};

beforeEach(async () => {
  logs = '';
  server = createServer((req, res) => void answer(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/siteverify`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

const verifier = (options: { secret?: string; timeoutMs?: number } = {}) =>
  createTurnstile({
    secret: SECRET,
    hostname: 'dorm.example.test',
    log: createLogger({
      level: 'trace',
      destination: { write: (line: string) => void (logs += line) },
    }),
    url,
    ...options,
  });

async function codeOf(attempt: Promise<void>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
  return 'ok';
}
const check = (options?: Parameters<typeof verifier>[0]) =>
  codeOf(verifier(options).verify(TOKEN, '203.0.113.9', 'lookup'));

describe('Turnstile siteverify', () => {
  it('gets the secret, the token and the address of the visitor', async () => {
    let sent: unknown;
    answer = async (req, res) => {
      sent = { method: req.method, body: JSON.parse(await text(req)) as unknown };
      res.end(JSON.stringify(GOOD));
    };
    expect(await check()).toBe('ok');
    expect(sent).toEqual({
      method: 'POST',
      body: { secret: SECRET, response: TOKEN, remoteip: '203.0.113.9' },
    });
  });

  it('is not asked about a missing token', async () => {
    answer = () => {
      throw new Error('must not be called');
    };
    expect(await codeOf(verifier().verify('', '203.0.113.9', 'lookup'))).toBe('CAPTCHA_FAILED');
  });

  it.each([
    ['success: false', { success: false, 'error-codes': ['invalid-input-response'] }],
    ['a used token', { success: false, 'error-codes': ['timeout-or-duplicate'] }],
    ['another hostname', { ...GOOD, hostname: 'evil.example' }],
    ['no hostname', { ...GOOD, hostname: undefined }],
    ['another action', { ...GOOD, action: 'booking' }],
    ['no action', { ...GOOD, action: undefined }],
  ])('refuses %s', async (_case, body) => {
    reply(body);
    expect(await check()).toBe('CAPTCHA_FAILED');
  });

  it.each([
    ['its own error', { success: false, 'error-codes': ['internal-error'] }, 200],
    ['a wrong secret of ours', { success: false, 'error-codes': ['invalid-input-secret'] }, 200],
    ['an HTTP error that claims success', GOOD, 502],
    ['something else than JSON', '<html>', 200],
    ['JSON without success', { ok: true }, 200],
    ['null', 'null', 200],
  ])('fails closed on %s', async (_case, body, status) => {
    reply(body, status);
    expect(await check()).toBe('CAPTCHA_UNAVAILABLE');
  });

  it('fails closed when it does not answer in time, also in the middle of an answer', async () => {
    expect(TURNSTILE_TIMEOUT_MS).toBe(5000);
    answer = () => undefined;
    expect(await check({ timeoutMs: 200 })).toBe('CAPTCHA_UNAVAILABLE');
    answer = (_req, res) => void res.write('{"success":');
    expect(await check({ timeoutMs: 200 })).toBe('CAPTCHA_UNAVAILABLE');
  });

  it('fails closed when it cannot be reached', async () => {
    answer = (req) => void req.socket.destroy();
    expect(await check()).toBe('CAPTCHA_UNAVAILABLE');
  });

  it('logs why, without the token or the secret', async () => {
    reply({ success: false, 'error-codes': ['invalid-input-secret'], echo: TOKEN });
    await check();
    expect(logs).toContain('invalid-input-secret');
    reply({ ...GOOD, action: 'booking' });
    await check();
    expect(logs).not.toContain(TOKEN);
    expect(logs).not.toContain(SECRET);
  });

  it('skips hostname and action only for a test key, whose answers have neither', async () => {
    const dummy = { success: true, hostname: 'example.com', 'error-codes': [] };
    reply(dummy);
    expect(await check({ secret: '1x0000000000000000000000000000000AA' })).toBe('ok');
    expect(await check()).toBe('CAPTCHA_FAILED');
  });
});
