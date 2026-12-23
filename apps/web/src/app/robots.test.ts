import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeSite } from '@/test/site-fixtures';

import robots from './robots';

const getSite = vi.hoisted(() => vi.fn());
const connection = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/lib/api/server', () => ({ getSite }));
vi.mock('next/server', () => ({ connection }));

beforeEach(() => {
  vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
  getSite.mockReset();
  connection.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/robots.txt (AC-35)', () => {
  it('follows `indexable` of the dorm profile: blocks everything while it is false', async () => {
    getSite.mockResolvedValue(makeSite({ indexable: false }));
    expect(await robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });

  it('allows the public pages and points at the sitemap once indexable', async () => {
    getSite.mockResolvedValue(makeSite({ indexable: true }));
    const rules = await robots();
    expect(rules.sitemap).toBe('https://dorm.example.com/sitemap.xml');
    expect(rules.rules).toMatchObject({
      userAgent: '*',
      allow: ['/', '/rooms', '/privacy'],
      disallow: expect.arrayContaining(['/admin', '/my', '/api', '/rooms/*/book']),
    });
  });

  it('blocks everything when the API cannot say (fails closed, R10)', async () => {
    getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    expect(await robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });

  it('is made for each request, so a change of SITE_INDEXABLE shows at once', async () => {
    getSite.mockResolvedValue(makeSite());
    await robots();
    expect(connection).toHaveBeenCalledOnce();
  });
});
