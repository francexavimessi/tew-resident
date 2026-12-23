import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { makeBooking, makePayment } from '@/test/booker-fixtures';
import { fakeTurnstile } from '@/test/fake-turnstile';
import { makeSite } from '@/test/site-fixtures';

import MyBookingsPage from './page';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), getSite: vi.fn() }));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, ...api };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { ApiError } = await import('@/lib/api/server');

const answers = {
  '/api/booker/session': { maskedEmail: 'so***@example.com', scope: 'EMAIL' },
  '/api/booker/items': { bookings: [makeBooking()], visits: [] },
  '/api/booker/payment-info': makePayment(),
};
beforeEach(() => {
  sessionStorage.clear();
  fakeTurnstile();
  api.getSite.mockReset().mockResolvedValue(makeSite());
  api.apiGet
    .mockReset()
    .mockImplementation((path: keyof typeof answers) => Promise.resolve(answers[path]));
});
afterEach(() => {
  delete window.turnstile;
});

describe('/my/bookings', () => {
  it('shows the items of the booker session, and no other session', async () => {
    render(await MyBookingsPage());
    expect(screen.getByRole('heading', { name: /ห้อง 301/ })).toBeVisible();
    for (const [, , options] of api.apiGet.mock.calls)
      expect(options).toEqual({ session: 'booker' });
  });

  it('is the lookup without a session, never the login page', async () => {
    api.apiGet.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    render(await MyBookingsPage());
    expect(screen.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
  });

  it('shows the items without the account when only that fails', async () => {
    api.apiGet.mockImplementation((path: keyof typeof answers) =>
      path === '/api/booker/payment-info'
        ? Promise.reject(new ApiError(500, 'INTERNAL', 'x'))
        : Promise.resolve(answers[path]),
    );
    render(await MyBookingsPage());
    expect(screen.getByRole('heading', { name: /ห้อง 301/ })).toBeVisible();
  });

  it('fails as a page when the items cannot be read: "nothing" would be wrong', async () => {
    api.apiGet.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    await expect(MyBookingsPage()).rejects.toThrow();
  });
});
