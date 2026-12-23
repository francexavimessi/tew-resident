import { publicRoomTypesSchema } from '@tew-resident/shared/schemas/public';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  apiBaseUrl,
  apiGet,
  getRooms,
  getRoomSuggestions,
  getSitemap,
  isNotFound,
} from './server';

const incoming = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));

vi.mock('next/headers', () => ({
  headers: vi.fn(() => Promise.resolve(incoming.headers)),
  cookies: vi.fn(() =>
    Promise.resolve({
      get: (name: string) => {
        const value = incoming.cookies.get(name);
        return value === undefined ? undefined : { name, value };
      },
    }),
  ),
}));

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const TYPES = [{ code: 'air', name: 'แอร์' }];

function lastRequest(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  const [input, init] = call;
  return { url: input instanceof Request ? input.url : input.toString(), init: init ?? {} };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('API_INTERNAL_URL', 'http://api.internal:4000/');
  incoming.headers = new Headers();
  incoming.cookies = new Map();
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('apiGet', () => {
  it('calls the API on API_INTERNAL_URL without any cache (AC-5, R12)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: TYPES }));

    await apiGet('/api/public/room-types', publicRoomTypesSchema);

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.internal:4000/api/public/room-types');
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('passes on the request id, and no cookie: what everyone sees needs none', async () => {
    incoming.headers = new Headers({
      'x-request-id': 'req-42',
      authorization: 'Bearer x',
      'user-agent': 'test',
    });
    incoming.cookies = new Map([['tr_session', 'account-token']]);
    fetchMock.mockResolvedValue(jsonResponse(200, { data: TYPES }));

    await apiGet('/api/public/room-types', publicRoomTypesSchema);

    const sent = new Headers(lastRequest().init.headers);
    expect(Object.fromEntries(sent)).toEqual({
      accept: 'application/json',
      'x-request-id': 'req-42',
    });
  });

  it('passes on the one session cookie a personal request names, and no other', async () => {
    vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
    incoming.cookies = new Map([
      ['__Host-tr_session', 'account-token'],
      ['tr_session', 'planted'],
      ['__Host-tr_booker', 'booker-token'],
      ['_ga', 'x'],
    ]);
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, { data: TYPES })));
    const sentCookie = () => new Headers(lastRequest().init.headers).get('cookie');

    await apiGet('/api/x', publicRoomTypesSchema, { session: 'account' });
    expect(sentCookie()).toBe('__Host-tr_session=account-token');
    expect(lastRequest().init.cache).toBe('no-store');
    await apiGet('/api/x', publicRoomTypesSchema, { session: 'booker' });
    expect(sentCookie()).toBe('__Host-tr_booker=booker-token');
  });

  it('returns `data`, checked against the shared contract', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: TYPES }));
    await expect(apiGet('/api/public/room-types', publicRoomTypesSchema)).resolves.toEqual(TYPES);
  });

  it('rejects a body that breaks the contract instead of rendering it', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { data: [{ code: 'air', name: 'แอร์', ownerEmail: 'x@y.z' }] }),
    );
    await expect(apiGet('/api/public/room-types', publicRoomTypesSchema)).rejects.toThrow();
  });

  it('turns an API error into an ApiError with the Thai field messages', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        error: {
          code: 'VALIDATION',
          message: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่',
          fields: { min: 'ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท' },
        },
      }),
    );

    const error: unknown = await apiGet('/api/public/room-types', publicRoomTypesSchema).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION',
      fields: { min: 'ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท' },
    });
  });

  it('recognises a 404, so pages can show their not-found page', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'ไม่พบข้อมูลที่ต้องการ' } }),
    );
    const error = await apiGet('/api/public/rooms/9999', publicRoomTypesSchema).catch(
      (e: unknown) => e,
    );
    expect(isNotFound(error)).toBe(true);
    expect(isNotFound(new Error('x'))).toBe(false);
  });

  it('still throws an ApiError when an error body is not JSON (a proxy page)', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(apiGet('/api/public/site', publicRoomTypesSchema)).rejects.toMatchObject({
      status: 502,
      code: 'INTERNAL',
    });
  });
});

describe('getRooms', () => {
  it('sends the /rooms filters as the API query', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        data: { floors: [], summary: { availableCount: 0, totalCount: 0 }, floorOptions: [] },
      }),
    );
    await getRooms({ floor: '3', type: 'air', min: '3000', available: '1' });
    expect(lastRequest().url).toBe(
      'http://api.internal:4000/api/public/rooms?floor=3&type=air&min=3000&available=1',
    );
  });
});

describe('getRoomSuggestions', () => {
  it('sends only the parameters it is given, and returns the cards', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, { data: [] })));

    await expect(getRoomSuggestions({ limit: 6 })).resolves.toEqual([]);
    expect(lastRequest().url).toBe('http://api.internal:4000/api/public/room-suggestions?limit=6');

    await getRoomSuggestions({ limit: 3, exclude: 'A101', type: 'air' });
    expect(lastRequest().url).toBe(
      'http://api.internal:4000/api/public/room-suggestions?limit=3&exclude=A101&type=air',
    );
  });
});

describe('getSitemap', () => {
  it('reads every live room and its last change from /api/public/sitemap', async () => {
    const data = {
      rooms: [{ number: '301', lastModified: '2026-12-01T03:00:00.000Z' }],
      siteLastModified: '2026-12-05T00:00:00.000Z',
    };
    fetchMock.mockResolvedValue(jsonResponse(200, { data }));
    await expect(getSitemap()).resolves.toEqual(data);
    expect(lastRequest().url).toBe('http://api.internal:4000/api/public/sitemap');
  });
});

describe('apiBaseUrl', () => {
  it('uses API_INTERNAL_URL without its trailing slash', () => {
    expect(apiBaseUrl({ API_INTERNAL_URL: 'http://api:4000/', NODE_ENV: 'production' })).toBe(
      'http://api:4000',
    );
  });

  it('falls back to the local API in development', () => {
    expect(apiBaseUrl({ NODE_ENV: 'development' })).toBe('http://127.0.0.1:4000');
  });

  it('refuses to guess in production', () => {
    expect(() => apiBaseUrl({ NODE_ENV: 'production' })).toThrow(/API_INTERNAL_URL/);
  });

  it('accepts only an http(s) URL', () => {
    expect(() => apiBaseUrl({ API_INTERNAL_URL: 'api:4000', NODE_ENV: 'production' })).toThrow(
      /API_INTERNAL_URL/,
    );
  });
});
