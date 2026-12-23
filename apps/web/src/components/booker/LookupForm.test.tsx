import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';

import { LookupForm } from './LookupForm';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo: mocks.goTo }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

let turnstile: ReturnType<typeof fakeTurnstile>;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  turnstile = fakeTurnstile();
  mocks.goTo.mockReset().mockReturnValue(new Promise(() => undefined));
  mocks.apiRequest.mockReset().mockResolvedValue({
    verificationId: REQUEST_ID,
    maskedEmail: 'so***@example.com',
    resendAvailableAt: '2026-12-24T03:01:00.000Z',
  });
});
afterEach(() => {
  delete window.turnstile;
});

const setup = () => render(<LookupForm siteKey={TEST_SITE_KEY} contact={CONTACT} />);
async function ask(email = 'somying@example.com') {
  const user = userEvent.setup();
  await turnstile.pass('abc');
  await user.type(screen.getByRole('textbox', { name: 'อีเมล' }), email);
  await user.click(screen.getByRole('button', { name: 'ส่งรหัสไปที่อีเมล' }));
  return user;
}

describe('LookupForm', () => {
  it('sends the email with a token of its own, and asks for the code', async () => {
    setup();
    expect(screen.getByRole('button', { name: 'ส่งรหัสไปที่อีเมล' })).toBeDisabled();
    await ask();
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/public/booker-lookup',
      expect.objectContaining({ body: { email: 'somying@example.com', turnstileToken: 'abc' } }),
    );
    expect(turnstile.render.mock.calls[0]?.[1]).toMatchObject({ action: 'lookup' });
    expect(await screen.findByRole('textbox', { name: /รหัส/ })).toBeVisible();
  });

  it('says the same whether there is something to find or not (AC-48, R16)', async () => {
    const { container } = setup();
    await ask();
    await screen.findByRole('textbox', { name: /รหัส/ });
    expect(container).toHaveTextContent('ถ้ามีรายการ เราส่งรหัสไปที่อีเมลแล้ว');
    expect(container).not.toHaveTextContent(/ไม่พบการจอง|ไม่มีการจอง/);
  });

  it('opens the bookings with a full load once the code is right', async () => {
    setup();
    await ask();
    const code = await screen.findByRole('textbox', { name: /รหัส/ });
    mocks.apiRequest.mockResolvedValue({ outcome: 'EMAIL_VERIFIED' });
    fireEvent.input(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
    await vi.waitFor(() => expect(mocks.goTo).toHaveBeenCalledWith('/my/bookings'));
    expect(sessionStorage).toHaveLength(0);
  });

  it('reads the session when no answer came to the code', async () => {
    setup();
    await ask();
    const code = await screen.findByRole('textbox', { name: /รหัส/ });
    mocks.apiRequest.mockImplementation((_: string, path: string) =>
      path === '/api/booker/session'
        ? Promise.resolve({ maskedEmail: 'x', scope: 'EMAIL' })
        : Promise.reject(new ApiError(0, 'NETWORK', 'x')),
    );
    fireEvent.input(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
    await vi.waitFor(() => expect(mocks.goTo).toHaveBeenCalledWith('/my/bookings'));
  });

  it('is at the code again after a reload', async () => {
    const first = setup();
    await ask();
    await screen.findByRole('textbox', { name: /รหัส/ });
    first.unmount();
    setup();
    expect(screen.getByRole('textbox', { name: /รหัส/ })).toBeVisible();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('somying@example.com');
  });

  it('looks for the session when somebody comes back from the mail app', async () => {
    setup();
    await ask();
    await screen.findByRole('textbox', { name: /รหัส/ });
    mocks.refresh.mockReset();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(mocks.refresh).toHaveBeenCalled();
  });
});
