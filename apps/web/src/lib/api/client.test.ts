import { meSchema } from '@tew-resident/shared/schemas/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { makeMe } from '@/test/account-fixtures';

import { apiRequest } from './client';
import { ApiError } from './error';

const fetchMock = vi.fn<typeof fetch>();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

async function failure(): Promise<ApiError> {
  const error: unknown = await apiRequest('POST', '/api/x', { body: {}, schema: z.null() }).catch(
    (e: unknown) => e,
  );
  if (!(error instanceof ApiError)) throw new Error('expected an ApiError', { cause: error });
  return error;
}

describe('apiRequest', () => {
  it('sends JSON to this site and returns `data`, checked against the contract', async () => {
    fetchMock.mockResolvedValue(json(200, { data: makeMe() }));
    const body = { email: 'a@b.co', password: 'x' };
    await expect(
      apiRequest('POST', '/api/auth/login', { body, schema: meSchema }),
    ).resolves.toEqual(makeMe());

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/login');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(body), cache: 'no-store' });
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  });

  it('sends no content type without a body: the API refuses empty JSON (logout)', async () => {
    fetchMock.mockResolvedValue(json(200, { data: null }));
    await apiRequest('POST', '/api/auth/logout', { schema: z.null() });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('leaves the content type of a form with a file to the browser', async () => {
    fetchMock.mockResolvedValue(json(200, { data: null }));
    const body = new FormData();
    await apiRequest('POST', '/api/x', { body, schema: z.null() });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe(body);
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
  });

  it('throws the code, Thai message, fields and retryAfter of the API', async () => {
    const error = { code: 'RATE_LIMITED', message: 'รอสักครู่', retryAfter: 90 };
    fetchMock.mockResolvedValue(json(429, { error }));
    expect(await failure()).toMatchObject({ status: 429, ...error });

    const fields = { email: 'กรุณากรอกอีเมล' };
    fetchMock.mockResolvedValue(
      json(400, { error: { code: 'VALIDATION', message: 'ข้อมูลไม่ถูกต้อง', fields } }),
    );
    expect(await failure()).toMatchObject({ status: 400, code: 'VALIDATION', fields });
  });

  it('says so in Thai when there is no connection', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = await failure();
    expect(error).toMatchObject({ status: 0, code: 'NETWORK' });
    expect(error.message).toContain('อินเทอร์เน็ต');
  });

  it('gives up on a server that never answers', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    await expect(
      apiRequest('GET', '/api/x', { schema: z.null(), timeoutMs: 5 }),
    ).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('never shows the page of a proxy while the API restarts (503)', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 503 }));
    const error = await failure();
    expect(error).toMatchObject({ status: 503, code: 'INTERNAL' });
    expect(error.message).toBe('ระบบยังไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง');
  });

  it('is an error when the answer breaks the contract', async () => {
    fetchMock.mockResolvedValue(json(200, { data: { unexpected: true } }));
    expect(await failure()).toMatchObject({ code: 'INTERNAL' });
  });
});
