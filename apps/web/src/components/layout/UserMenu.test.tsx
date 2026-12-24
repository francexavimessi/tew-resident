import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LeaveGuard } from '@/components/admin/LeaveGuard';
import { ApiError } from '@/lib/api/error';
import { rememberSignIn } from '@/lib/session-hint';
import { makeMe } from '@/test/account-fixtures';

import { UserMenu } from './UserMenu';

const { apiRequest, goTo } = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

const loginLink = () => screen.queryByRole('link', { name: 'เข้าสู่ระบบ' });
const menuButton = () => screen.findByRole('button', { name: /^บัญชี/ });

beforeEach(() => {
  window.localStorage.clear();
  apiRequest.mockReset().mockResolvedValue(makeMe());
  goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});

describe('UserMenu on a public page', () => {
  it('is a login link in the HTML everybody gets, which works without JavaScript', () => {
    rememberSignIn();
    const html = renderToString(<UserMenu />);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('<button');
  });

  it('asks nothing of the API for a visitor who never signed in here', () => {
    render(<UserMenu />);
    expect(loginLink()).toHaveAttribute('href', '/login');
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('becomes the menu of the person once the API has said who it is', async () => {
    rememberSignIn();
    render(<UserMenu />);
    const slot = loginLink()?.closest('[data-slot=user-menu]');
    const size = slot?.className;
    const button = await menuButton();
    expect(loginLink()).toBeNull();
    // Same box before and after: nothing on the page moves.
    expect(button.closest('[data-slot=user-menu]')).toBe(slot);
    expect(slot?.className).toBe(size);
    expect(size).toMatch(/\bw-/);
  });

  it('stays the login link when the session has ended, and stops asking', async () => {
    rememberSignIn();
    apiRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    render(<UserMenu />).unmount();
    await waitFor(() => expect(window.localStorage.length).toBe(0));
    render(<UserMenu />);
    expect(loginLink()).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('keeps asking on later pages when only the connection failed', async () => {
    rememberSignIn();
    apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    render(<UserMenu />);
    await waitFor(() => expect(apiRequest).toHaveBeenCalled());
    expect(loginLink()).toBeInTheDocument();
    expect(window.localStorage.length).toBe(1);
  });
});

describe('UserMenu of a signed-in person', () => {
  const links = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));

  it('is there at once on a page that knows the person', async () => {
    const user = userEvent.setup();
    render(<UserMenu person={makeMe()} />);
    const button = await menuButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('สมหญิง ใจดี')).toBeVisible();
    expect(links()).toEqual(['/resident', '/my/account']);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('has only the pages that an admin or a former resident can open', async () => {
    const user = userEvent.setup();
    for (const [role, pages] of [
      ['ADMIN', ['/admin', '/my/account']],
      ['RESIDENT', ['/my/account']],
    ] as const) {
      const person = makeMe({ role, isCurrentResident: false, residence: null });
      const { unmount } = render(<UserMenu person={person} />);
      await user.click(await menuButton());
      expect(links()).toEqual(pages);
      unmount();
    }
  });

  it('closes with Escape, giving the focus back, and when the focus or a click leaves it', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">before</button>
        <UserMenu person={makeMe()} />
        <button type="button">outside</button>
      </>,
    );
    const button = await menuButton();
    await user.click(button);
    await user.tab();
    expect(screen.getByRole('link', { name: 'ห้องของฉัน' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();

    await user.click(button);
    await user.tab({ shift: true });
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'outside' }));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('signs out: ends the session, forgets the hint and loads the login page anew', async () => {
    rememberSignIn();
    apiRequest.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<UserMenu person={makeMe()} />);
    await user.click(await menuButton());
    await user.click(screen.getByRole('button', { name: 'ออกจากระบบ' }));
    expect(apiRequest).toHaveBeenCalledWith('POST', '/api/auth/logout', expect.anything());
    expect(window.localStorage.length).toBe(0);
    expect(goTo).toHaveBeenCalledWith('/login');
  });

  it('has the focus on its button after the question on logout was answered with staying', async () => {
    const user = userEvent.setup();
    render(
      <>
        <UserMenu person={makeMe()} />
        <LeaveGuard isActive />
      </>,
    );
    const button = await menuButton();
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'ออกจากระบบ' }));
    await user.click(screen.getByRole('button', { name: 'อยู่หน้านี้ต่อ' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
