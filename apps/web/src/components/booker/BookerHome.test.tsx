import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { CONTACT, makeBooking, NOW } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';

import { BookerHome } from './BookerHome';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo: mocks.goTo }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

const session = { maskedEmail: 'so***@example.com', scope: 'EMAIL' as const };
const view = {
  session,
  items: { bookings: [makeBooking()], visits: [] },
  serverNow: NOW,
  payment: null,
};
const lookup = () => screen.queryByRole('textbox', { name: 'อีเมล' });

beforeEach(() => {
  sessionStorage.clear();
  fakeTurnstile();
  mocks.apiRequest.mockReset().mockResolvedValue(session);
  mocks.goTo.mockReset().mockReturnValue(new Promise(() => undefined));
  window.history.replaceState(null, '', '/my/bookings');
});
afterEach(() => {
  delete window.turnstile;
});

describe('BookerHome', () => {
  it('asks for the email without a session, and tells residents where to go', () => {
    render(<BookerHome view={null} siteKey={TEST_SITE_KEY} contact={CONTACT} />);
    expect(lookup()).toBeVisible();
    expect(screen.getByRole('link', { name: 'เข้าสู่ระบบผู้อาศัย' })).toHaveAttribute('href', '/login');
  });

  it('says so when the session ends while the page is open', () => {
    const props = { siteKey: TEST_SITE_KEY, contact: CONTACT };
    const { rerender } = render(<BookerHome view={view} {...props} />);
    expect(lookup()).not.toBeInTheDocument();
    rerender(<BookerHome view={null} {...props} />);
    expect(lookup()).toBeVisible();
    expect(screen.getByText(/หมดเวลาดูรายการ/)).toBeVisible();
  });

  it('exchanges the token of a manage link, and loads the item', async () => {
    window.history.replaceState(null, '', '/my/bookings#m=secret');
    render(<BookerHome view={null} siteKey={TEST_SITE_KEY} contact={CONTACT} />);
    await vi.waitFor(() => expect(mocks.goTo).toHaveBeenCalledWith('/my/bookings'));
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/public/manage-links/exchange',
      expect.objectContaining({ body: { token: 'secret' } }),
    );
    expect(window.location.hash).toBe('');
    expect(lookup()).not.toBeInTheDocument();
  });

  it('says that the item of a dead link is over, and offers the lookup', async () => {
    mocks.apiRequest.mockRejectedValue(
      new ApiError(410, 'LINK_EXPIRED', 'รายการนี้สิ้นสุดแล้ว ลิงก์จึงใช้ไม่ได้อีก'),
    );
    window.history.replaceState(null, '', '/my/bookings#m=secret');
    render(<BookerHome view={null} siteKey={TEST_SITE_KEY} contact={CONTACT} />);
    expect(await screen.findByText(/รายการนี้สิ้นสุดแล้ว/)).toBeVisible();
    expect(lookup()).toBeVisible();
  });

  it('can try a manage link again after no answer', async () => {
    mocks.apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    window.history.replaceState(null, '', '/my/bookings#m=secret');
    render(<BookerHome view={null} siteKey={TEST_SITE_KEY} contact={CONTACT} />);
    await userEvent.click(await screen.findByRole('button', { name: 'ลองใหม่' }));
    await vi.waitFor(() => expect(mocks.goTo).toHaveBeenCalled());
  });
});
