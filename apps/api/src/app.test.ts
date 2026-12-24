import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { loadEnv } from './config/env';

const ENV = {
  DATABASE_URL: 'postgres://localhost:5432/tew_resident_test',
  NODE_ENV: 'test',
  LOG_LEVEL: 'info',
};

const PUBLIC = { config: { access: 'PUBLIC' } } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function buildTestApp(overrides: Record<string, string> = {}) {
  const logLines: string[] = [];
  const app = buildApp(loadEnv({ ...ENV, ...overrides }), {
    logDestination: { write: (line: string) => void logLines.push(line) },
  });
  app.get('/ip', PUBLIC, (request) => ({
    data: { ip: request.ip, host: request.host, protocol: request.protocol },
  }));
  app.post('/echo-nothing', PUBLIC, () => ({ data: 'ok' }));
  app.get<{ Params: { id: string } }>('/things/:id', PUBLIC, (request) => ({
    data: request.params.id,
  }));
  const logs = () => logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { app, logs, logLines };
}

describe('time to send a request', () => {
  it('is longer than the 180 s in which the web app sends an upload, and has an end', () => {
    const { requestTimeout, headersTimeout } = buildTestApp().app.server;
    expect(headersTimeout).toBeLessThan(requestTimeout); // or Node ends nothing
    expect(requestTimeout).toBeGreaterThan(180_000);
    expect(requestTimeout).toBeLessThanOrEqual(200_000);
  });
});

describe('security headers', () => {
  it.each(['/ip', '/api/health/live', '/no-such-route', '/things/%zz'])(
    'are on %s',
    async (url) => {
      const { headers } = await buildTestApp().app.inject({ method: 'GET', url });
      expect(headers).toMatchObject({
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
      });
    },
  );
});

describe('x-request-id', () => {
  it('generates a UUID when the client sends none', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/ip' });
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('gives each request its own id', async () => {
    const { app } = buildTestApp();
    const first = await app.inject({ method: 'GET', url: '/ip' });
    const second = await app.inject({ method: 'GET', url: '/ip' });
    expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
  });

  it('keeps a well-formed id sent by the web app', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'GET',
      url: '/ip',
      headers: { 'x-request-id': 'web-01J9Z.abc_123' },
    });
    expect(res.headers['x-request-id']).toBe('web-01J9Z.abc_123');
  });

  it.each([
    ['too long', 'a'.repeat(129)],
    ['spaces', 'two words'],
    ['markup', '<script>alert(1)</script>'],
    ['log forging', 'abc\\n{"level":60}'],
    ['empty', ''],
  ])('replaces an unsafe incoming id (%s)', async (_case, incoming) => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'GET',
      url: '/ip',
      headers: { 'x-request-id': incoming },
    });
    expect(res.headers['x-request-id']).toMatch(UUID);
  });
});

describe('client address behind the proxy (TRUSTED_PROXIES)', () => {
  const COMPOSE = { TRUSTED_PROXIES: '172.28.0.0/16' };

  async function seenFrom(
    remoteAddress: string,
    headers: Record<string, string> = {},
    overrides: Record<string, string> = COMPOSE,
  ) {
    const { app } = buildTestApp(overrides);
    const res = await app.inject({ method: 'GET', url: '/ip', remoteAddress, headers });
    return res.json<{ data: { ip: string; host: string; protocol: string } }>().data;
  }

  it('uses the last X-Forwarded-For hop when the peer is a trusted proxy', async () => {
    // The first entry is whatever the client claimed; only the hop Caddy appended is used.
    const forwarded = { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' };
    expect((await seenFrom('172.28.0.5', forwarded)).ip).toBe('198.51.100.7');
    expect((await seenFrom('::ffff:172.28.0.5', forwarded)).ip).toBe('198.51.100.7');
  });

  it('trusts one proxy hop only, even when the next one is on the list too', async () => {
    const forwarded = { 'x-forwarded-for': '10.0.0.9, 172.28.0.20' };
    expect((await seenFrom('172.28.0.5', forwarded)).ip).toBe('172.28.0.20');
  });

  it('takes the host and protocol from a trusted proxy', async () => {
    const forwarded = { 'x-forwarded-host': 'dorm.example.com', 'x-forwarded-proto': 'https' };
    expect(await seenFrom('172.28.0.5', forwarded)).toMatchObject({
      host: 'dorm.example.com',
      protocol: 'https',
    });
  });

  it.each(['172.18.0.5', '10.0.0.4', '192.168.1.9', '127.0.0.1', '198.51.100.50'])(
    'ignores every X-Forwarded-* header from %s, which is not on the list',
    async (peer) => {
      const seen = await seenFrom(peer, {
        host: 'api:4000',
        'x-forwarded-for': '203.0.113.9',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'https',
      });
      expect(seen).toEqual({ ip: peer, host: 'api:4000', protocol: 'http' });
    },
  );

  it('trusts only this machine by default', async () => {
    const forwarded = { 'x-forwarded-for': '198.51.100.7' };
    expect((await seenFrom('127.0.0.1', forwarded, {})).ip).toBe('198.51.100.7');
    expect((await seenFrom('::1', forwarded, {})).ip).toBe('198.51.100.7');
    expect((await seenFrom('172.28.0.5', forwarded, {})).ip).toBe('172.28.0.5');
  });

  it('uses the peer address when nothing was forwarded', async () => {
    expect((await seenFrom('172.28.0.5')).ip).toBe('172.28.0.5');
  });
});

describe('request logging', () => {
  it('logs requestId and latency for each request', async () => {
    const { app, logs } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/ip' });

    const completed = logs().find((entry) => entry.msg === 'request completed');
    expect(completed).toMatchObject({
      requestId: res.headers['x-request-id'],
      res: { statusCode: 200 },
      responseTime: expect.any(Number),
    });
  });

  it('never logs the request body, cookies or authorization headers', async () => {
    const { app, logLines } = buildTestApp();
    await app.inject({
      method: 'POST',
      url: '/echo-nothing',
      headers: {
        origin: 'http://localhost:3000',
        cookie: 'tr_session=sentinel-session-cookie',
        authorization: 'Bearer sentinel-bearer',
      },
      payload: { email: 'body-sentinel@example.test', password: 'sentinel-body-password' },
    });

    const text = logLines.join('');
    expect(text).not.toContain('sentinel-session-cookie');
    expect(text).not.toContain('sentinel-bearer');
    expect(text).not.toContain('body-sentinel@example.test');
    expect(text).not.toContain('sentinel-body-password');
  });
});

describe('what request logs leave out', () => {
  it('logs the path of a request without its query string', async () => {
    const { app, logs, logLines } = buildTestApp();
    await app.inject({ method: 'GET', url: '/ip?token=sentinel-query&q=1' });
    await app.inject({ method: 'GET', url: '/nowhere?email=sentinel-query@example.test' });

    expect(logLines.join('')).not.toContain('sentinel-query');
    const urls = logs().flatMap((entry) => (entry.req as { url?: string } | undefined)?.url ?? []);
    expect(urls).toEqual(['/ip', '/nowhere']);
  });

  it('never writes the raw bytes of a malformed request, even at trace level', async () => {
    const { app, logs, logLines } = buildTestApp({ LOG_LEVEL: 'trace' });
    await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const { port } = app.server.address() as AddressInfo;
      await new Promise<void>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () =>
          socket.write(
            'GET /ip HTTP/1.1\r\nHost: x\r\nCookie: s=sentinel-raw\r\nbad header\r\n\r\n',
          ),
        );
        socket.on('error', reject).on('close', () => resolve());
        socket.resume();
      });
    } finally {
      await app.close();
    }

    const entry = logs().find(({ msg }) => msg === 'client error');
    expect(entry).toMatchObject({ err: { code: expect.stringMatching(/^HPE_/) } });
    const text = logLines.join('');
    expect(text).not.toContain('sentinel-raw');
    // A Buffer is written as a list of byte values.
    expect(text).not.toContain([...Buffer.from('sentinel-raw')].join(','));
  });
});

describe('paths the router rejects', () => {
  it.each([
    ['an over-long path segment', `/things/${'A'.repeat(200)}`],
    ['a malformed percent escape', '/things/%E0%A4%A'],
  ])(
    'answers %s with 404 NOT_FOUND in the API format, without echoing the path',
    async (_case, url) => {
      const { app } = buildTestApp();
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        error: { code: 'NOT_FOUND', message: 'ไม่พบข้อมูลที่ต้องการ' },
      });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-request-id']).toMatch(UUID);
      expect(res.body).not.toContain('AAAA');
    },
  );
});
