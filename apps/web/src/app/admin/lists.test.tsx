import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import {
  makeAdminBookingItem,
  makeBlock,
  makePage,
  makeTenancyItem,
} from '@/test/admin-booking-fixtures';

import BlocklistPage from './blocklist/page';
import BookingsPage from './bookings/page';
import ResidentsPage from './residents/page';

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

type Query = Record<string, string | string[]>;
const PAGES = {
  bookings: { Page: BookingsPage, item: makeAdminBookingItem() },
  residents: { Page: ResidentsPage, item: makeTenancyItem() },
  blocklist: { Page: BlocklistPage, item: makeBlock() },
};
async function show(name: keyof typeof PAGES, query: Query = {}) {
  const { Page, item } = PAGES[name];
  apiGet.mockResolvedValue(makePage([item]));
  render(await Page({ searchParams: Promise.resolve(query) }));
  return apiGet.mock.calls[0]?.[0];
}

beforeEach(() => {
  apiGet.mockReset();
  requirePageRole.mockReset().mockResolvedValue({});
});

describe('the lists of the back office', () => {
  it.each([
    ['bookings', {}, '/api/admin/bookings'],
    ['bookings', { status: 'PENDING', page: '2' }, '/api/admin/bookings?status=PENDING&page=2'],
    ['bookings', { status: 'x', page: 'y' }, '/api/admin/bookings'],
    ['residents', {}, '/api/admin/tenancies?status=ACTIVE'],
    ['residents', { status: 'ENDED' }, '/api/admin/tenancies?status=ENDED'],
    ['blocklist', {}, '/api/admin/blocklist?status=ACTIVE'],
    ['blocklist', { status: 'REMOVED' }, '/api/admin/blocklist?status=REMOVED'],
  ] as const)('%s with %o asks for %s', async (name, query, path) => {
    expect(await show(name, query)).toBe(path);
    expect(apiGet.mock.calls[0]?.[2]).toEqual({ session: 'account' });
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('asks nothing for somebody who is not an admin', async () => {
    requirePageRole.mockRejectedValue(new Error('forbidden'));
    await expect(show('bookings')).rejects.toThrow('forbidden');
    expect(apiGet).not.toHaveBeenCalled();
  });
});
