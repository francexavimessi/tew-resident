import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { healthWait, type HealthWaitOptions } from './health-wait';

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

type Answer = [status: number, body: object];

/** Gives the answers in turn, and the last one for ever. */
async function fakeApi(...answers: Answer[]) {
  const asked = { count: 0 };
  const url = await serve((_request, response) => {
    const [status, body] = answers[Math.min(asked.count, answers.length - 1)]!;
    asked.count += 1;
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  return { url, asked };
}

const webIs = (status: number) => serve((_request, response) => response.writeHead(status).end());

const OK = { status: 'ok', db: 'ok', version: 'x' };
const starting: Answer = [200, { ...OK, jobs: 'starting' }];
const ready: Answer = [200, { ...OK, jobs: 'ok' }];
const down: Answer = [503, { status: 'error', db: 'error', version: 'x' }];
const stale: Answer = [503, { status: 'error', db: 'ok', jobs: 'stale', version: 'x' }];

async function run(options: HealthWaitOptions, args: string[] = []) {
  let output = '';
  const code = await healthWait(args, {
    readyMs: 5000,
    jobsMs: 5000,
    pollMs: 5,
    output: new PassThrough().on('data', (chunk: Buffer) => (output += chunk.toString())),
    ...options,
  });
  return { code, output };
}

describe('health-wait', () => {
  it('exits 1 when the time is over and the API still answers 503', async () => {
    const api = await fakeApi(down);
    const { code, output } = await run({ apiUrl: api.url, webUrl: await webIs(200), readyMs: 100 });
    expect(code).toBe(1);
    expect(output).toMatch(/api: 503 .*db: error/);
    expect(api.asked.count).toBeGreaterThan(1);
  });

  it('exits 0 at once on a 200 without `jobs` (a release without a worker)', async () => {
    const api = await fakeApi([200, OK]);
    expect((await run({ apiUrl: api.url, webUrl: await webIs(200) })).code).toBe(0);
    expect(api.asked.count).toBe(1);
  });

  it('waits while the jobs are starting and exits 0 when they are ok', async () => {
    const api = await fakeApi(down, starting, starting, ready);
    // `starting` counts as ready: the time for that may end long before the jobs are ok.
    expect((await run({ apiUrl: api.url, webUrl: await webIs(200) })).code).toBe(0);
    expect(api.asked.count).toBe(4);
  });

  it('exits 1 when the jobs do not get past starting', async () => {
    const api = await fakeApi(starting);
    const { code, output } = await run({
      apiUrl: api.url,
      webUrl: await webIs(200),
      jobsMs: 100,
    });
    expect(code).toBe(1);
    expect(output).toContain('jobs: starting');
  });

  it('exits 1 when the jobs become stale', async () => {
    const api = await fakeApi(starting, stale);
    const { code, output } = await run({ apiUrl: api.url, webUrl: await webIs(200), jobsMs: 100 });
    expect(code).toBe(1);
    expect(output).toContain('jobs: stale');
  });

  it('exits 1 when the web server does not answer 200', async () => {
    const api = await fakeApi(ready);
    const { code, output } = await run({ apiUrl: api.url, webUrl: await webIs(500), readyMs: 100 });
    expect(code).toBe(1);
    expect(output).toContain('web: 500');
  });

  it('ends on time when a server takes the request and never answers', async () => {
    const silent = await serve(() => undefined);
    const start = performance.now();
    const { code, output } = await run({ apiUrl: silent, webUrl: await webIs(200), readyMs: 150 });
    expect(code).toBe(1);
    expect(output).toContain('api: no answer');
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('takes the times from its arguments, and exits 2 for others', async () => {
    const api = await fakeApi(down);
    const urls = { apiUrl: api.url, webUrl: await webIs(200), readyMs: undefined };
    expect((await run(urls, ['--ready-seconds', '1'])).code).toBe(1);
    for (const args of [['--ready-seconds', 'soon'], ['--jobs-seconds', '0'], ['--other'], ['x']]) {
      const { code, output } = await run(urls, args);
      expect([args, code]).toEqual([args, 2]);
      expect(output).toContain('Usage: health-wait');
    }
  });
});
