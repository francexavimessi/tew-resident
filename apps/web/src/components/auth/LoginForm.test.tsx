import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeMe } from '@/test/account-fixtures';

import { LoginForm } from './LoginForm';

const { apiRequest, goTo } = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

const email = () => screen.getByRole('textbox', { name: 'อีเมล' });
const password = () => screen.getByLabelText('รหัสผ่าน');
const submit = () => screen.getByRole('button', { name: /เข้าสู่ระบบ/ });

async function signIn(typedEmail = 'a@example.com', typedPassword = 'correct horse') {
  const user = userEvent.setup();
  if (typedEmail) await user.type(email(), typedEmail);
  if (typedPassword) await user.type(password(), typedPassword);
  await user.click(submit());
  return user;
}

beforeEach(() => {
  window.localStorage.clear();
  apiRequest.mockReset().mockResolvedValue(makeMe());
  goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});

describe('LoginForm', () => {
  it('has a label for each field, and the names password managers look for', () => {
    render(<LoginForm />);
    expect(email()).toHaveAttribute('autocomplete', 'username');
    expect(email()).toHaveAttribute('type', 'email');
    expect(email()).toHaveAttribute('inputmode', 'email');
    expect(password()).toHaveAttribute('autocomplete', 'current-password');
    expect(password()).toHaveAttribute('type', 'password');
  });

  it('cannot be sent before JavaScript is ready, and would never put a password in the URL', () => {
    const page = document.createElement('div');
    page.innerHTML = renderToString(<LoginForm />);
    expect(page.querySelector('form')).toHaveAttribute('method', 'post');
    expect(page.querySelector('button[type=submit]')).toBeDisabled();
    expect(page.querySelector('noscript')?.textContent).toContain('JavaScript');
  });

  it('sends the normalized email and opens the home page of the person', async () => {
    render(<LoginForm />);
    await signIn(' A@Example.com ');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/auth/login',
      expect.objectContaining({ body: { email: 'a@example.com', password: 'correct horse' } }),
    );
    expect(goTo).toHaveBeenCalledWith('/resident');
  });

  it('goes back to the page the visitor came for', async () => {
    render(<LoginForm next="/admin/rooms?floor=3" />);
    await signIn();
    expect(goTo).toHaveBeenCalledWith('/admin/rooms?floor=3');
  });

  it('does not follow a link out of the site', async () => {
    render(<LoginForm next="//evil.com" />);
    await signIn();
    expect(goTo).toHaveBeenCalledWith('/resident');
  });

  it('has a temporary password changed first, and keeps the page', async () => {
    apiRequest.mockResolvedValue(makeMe({ mustChangePassword: true }));
    render(<LoginForm next="/my/account" />);
    await signIn();
    expect(goTo).toHaveBeenCalledWith('/change-password?next=/my/account');
  });

  it('asks for what is missing in Thai, tied to the field, and moves there', async () => {
    render(<LoginForm />);
    await signIn('', '');
    expect(email()).toBeInvalid();
    expect(email()).toHaveAccessibleDescription('กรุณากรอกอีเมลให้ถูกต้อง เช่น name@example.com');
    expect(password()).toHaveAccessibleDescription('กรุณากรอกรหัสผ่าน');
    expect(email()).toHaveFocus();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('shows one message for every wrong login, and keeps what was typed', async () => {
    apiRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'));
    render(<LoginForm />);
    await signIn();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    expect(alert).toHaveFocus();
    // At this page the 401 is about the password: no "your session has ended, sign in".
    expect(screen.queryByRole('link', { name: 'เข้าสู่ระบบอีกครั้ง' })).toBeNull();
    expect(email()).toHaveValue('a@example.com');
    expect(goTo).not.toHaveBeenCalled();
  });

  it('says how long to wait after too many attempts', async () => {
    apiRequest.mockRejectedValue(
      new ApiError(429, 'RATE_LIMITED', 'ทำรายการบ่อยเกินไป', undefined, 840),
    );
    render(<LoginForm />);
    await signIn();
    expect(screen.getByRole('alert')).toHaveTextContent('ลองใหม่ได้ในอีกประมาณ 14 นาที');
  });

  it('can be sent again after the connection failed', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้'));
    render(<LoginForm />);
    const user = await signIn();
    expect(screen.getByRole('alert')).toHaveTextContent('เชื่อมต่อกับระบบไม่ได้');
    await user.click(submit());
    expect(goTo).toHaveBeenCalledWith('/resident');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends once however often it is pressed, and says that it is working', async () => {
    let answer: (me: unknown) => void = () => undefined;
    apiRequest.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<LoginForm />);
    const user = await signIn();
    await user.click(submit());
    await user.type(password(), '{Enter}');
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(submit()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('กำลังเข้าสู่ระบบ');

    answer(makeMe());
    await waitFor(() => expect(goTo).toHaveBeenCalled());
    // The next page is loading: still not ready for another press.
    await user.click(submit());
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('shows and hides the password by keyboard', async () => {
    const user = userEvent.setup();
    render(<LoginForm />);
    const toggle = screen.getByRole('button', { name: 'แสดงรหัสผ่าน' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(password()).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
