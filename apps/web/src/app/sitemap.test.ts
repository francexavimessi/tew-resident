import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import sitemap from './sitemap';

const getSitemap = vi.hoisted(() => vi.fn());
const connection = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/lib/api/server', () => ({ getSitemap }));
vi.mock('next/server', () => ({ connection }));

beforeEach(() => {
  vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
  connection.mockClear();
  getSitemap.mockReset().mockResolvedValue({
    rooms: [
      { number: '501', lastModified: '2026-12-01T03:00:00.000Z' },
      { number: 'A-101', lastModified: '2026-12-10T08:30:00.000Z' },
    ],
    siteLastModified: '2026-12-05T00:00:00.000Z',
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/sitemap.xml (AC-35)', () => {
  it('lists /, /rooms, /privacy and every room of the API, as full URLs with lastmod', async () => {
    expect(await sitemap()).toEqual([
      { url: 'https://dorm.example.com/', lastModified: '2026-12-10T08:30:00.000Z' },
      { url: 'https://dorm.example.com/rooms', lastModified: '2026-12-10T08:30:00.000Z' },
      { url: 'https://dorm.example.com/privacy', lastModified: '2026-12-05T00:00:00.000Z' },
      { url: 'https://dorm.example.com/rooms/501', lastModified: '2026-12-01T03:00:00.000Z' },
      { url: 'https://dorm.example.com/rooms/A-101', lastModified: '2026-12-10T08:30:00.000Z' },
    ]);
  });

  it('dates / and /rooms by the profile when no room changed later, or there are no rooms', async () => {
    getSitemap.mockResolvedValue({ rooms: [], siteLastModified: '2026-12-05T00:00:00.000Z' });
    expect(await sitemap()).toEqual([
      { url: 'https://dorm.example.com/', lastModified: '2026-12-05T00:00:00.000Z' },
      { url: 'https://dorm.example.com/rooms', lastModified: '2026-12-05T00:00:00.000Z' },
      { url: 'https://dorm.example.com/privacy', lastModified: '2026-12-05T00:00:00.000Z' },
    ]);
  });

  it('asks the API on every request, so a new room is listed at once', async () => {
    await sitemap();
    await sitemap();
    expect(connection).toHaveBeenCalledTimes(2);
    expect(getSitemap).toHaveBeenCalledTimes(2);
  });

  it('never lists a booking page', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls.filter((url) => url.endsWith('/book'))).toEqual([]);
  });
});
