import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { makeAdminVisitItem } from '@/test/admin-visit-fixtures';

import VisitsPage from './visits/page';

const { apiGet, requirePageRole } = vi.hoisted(() => ({
  apiGet: vi.fn<(path: string, schema: unknown, options: unknown) => Promise<unknown>>(),
  requirePageRole: vi.fn(),
}));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, apiGet };
});
vi.mock('@/lib/auth', () => ({ requirePageRole }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

async function show(query: Record<string, string | string[]> = {}) {
  render(await VisitsPage({ searchParams: Promise.resolve(query) }));
  return apiGet.mock.calls[0]?.[0];
}

beforeEach(() => {
  // Already Friday in Bangkok, still Thursday in UTC.
  vi.useFakeTimers({ now: new Date('2026-12-24T17:30:00Z'), toFake: ['Date'] });
  apiGet.mockReset().mockResolvedValue({ visits: [makeAdminVisitItem()] });
  requirePageRole.mockReset().mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());

describe('/admin/visits', () => {
  it.each([
    [{}, '?from=2026-12-25&to=2026-12-25'],
    [{ date: '2026-12-20' }, '?from=2026-12-20&to=2026-12-20'],
    [
      { date: '2026-12-20', view: 'week', status: 'REQUESTED' },
      '?from=2026-12-14&to=2026-12-20&status=REQUESTED',
    ],
    [
      { date: '2026-13-01', view: 'year', status: 'x&to=2030-01-01' },
      '?from=2026-12-25&to=2026-12-25',
    ],
    [{ date: ['2026-12-20', 'x'], view: ['week'] }, '?from=2026-12-25&to=2026-12-25'],
  ])('%o asks for %s', async (query, asked) => {
    expect(await show(query)).toBe(`/api/admin/visits${asked}`);
    expect(apiGet.mock.calls[0]?.[2]).toEqual({ session: 'account' });
    expect(screen.getByRole('heading', { level: 1, name: 'นัดดูห้อง' })).toBeInTheDocument();
  });

  it('asks nothing for somebody who is not an admin', async () => {
    requirePageRole.mockRejectedValue(new Error('forbidden'));
    await expect(show()).rejects.toThrow('forbidden');
    expect(requirePageRole).toHaveBeenCalledWith(['ADMIN']);
    expect(apiGet).not.toHaveBeenCalled();
  });
});
