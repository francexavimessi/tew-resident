import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeMe } from '@/test/account-fixtures';

import { SetPasswordForm } from './SetPasswordForm';

const { apiRequest, goTo } = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

const first = () => screen.getByLabelText('รหัสผ่านใหม่');
const second = () => screen.getByLabelText('รหัสผ่านใหม่อีกครั้ง');

async function fill(password: string, again = password) {
  const user = userEvent.setup();
  await user.clear(first());
  await user.clear(second());
  await user.type(first(), password);
  await user.type(second(), again);
  await user.click(screen.getByRole('button', { name: 'บันทึกรหัสผ่าน' }));
}

beforeEach(() => {
  window.history.replaceState(null, '', '/set-password#token=the-token');
  apiRequest.mockReset().mockResolvedValue(makeMe());
  goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});

describe('SetPasswordForm', () => {
  it('sets the password with the token of the link and signs the resident in', async () => {
    render(<SetPasswordForm />);
    expect(window.location.hash).toBe('');
    expect(first()).toHaveAttribute('autocomplete', 'new-password');
    expect(second()).toHaveAttribute('autocomplete', 'new-password');
    expect(first()).toHaveAccessibleDescription(/อย่างน้อย 8 ตัวอักษร/);

    await fill('long enough');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/auth/password-token',
      expect.objectContaining({ body: { token: 'the-token', password: 'long enough' } }),
    );
    expect(goTo).toHaveBeenCalledWith('/resident');
  });

  it('opens /my/account for a former resident', async () => {
    apiRequest.mockResolvedValue(makeMe({ isCurrentResident: false, residence: null }));
    render(<SetPasswordForm />);
    await fill('long enough');
    expect(goTo).toHaveBeenCalledWith('/my/account');
  });

  it('keeps the token through mistakes in the form', async () => {
    render(<SetPasswordForm />);
    await fill('long enough', 'long enoagh');
    expect(second()).toHaveAccessibleDescription('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    expect(second()).toHaveFocus();
    await fill('short');
    expect(first()).toHaveAccessibleDescription(/รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร/);
    expect(apiRequest).not.toHaveBeenCalled();

    // An admin needs 12: only the API knows whose link this is.
    apiRequest.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION', 'ข้อมูลไม่ถูกต้อง', {
        password: 'รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร',
      }),
    );
    await fill('long enough');
    expect(first()).toHaveAccessibleDescription(/รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร/);
    expect(first()).toHaveFocus();
    await fill('longer than twelve');
    expect(apiRequest).toHaveBeenLastCalledWith(
      'POST',
      '/api/auth/password-token',
      expect.objectContaining({ body: { token: 'the-token', password: 'longer than twelve' } }),
    );
  });

  it.each([
    [404, 'NOT_FOUND'],
    [410, 'LINK_EXPIRED'],
  ])('offers a new link when this one cannot be used (%i)', async (status, code) => {
    apiRequest.mockRejectedValue(new ApiError(status, code, 'x'));
    render(<SetPasswordForm />);
    await fill('long enough');
    expect(screen.getByRole('heading', { name: 'ลิงก์หมดอายุหรือถูกใช้แล้ว' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'ขอลิงก์ใหม่' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    expect(screen.queryByLabelText('รหัสผ่านใหม่')).toBeNull();
  });

  it('says what to do without a token: after a reload, or with half a link', () => {
    window.history.replaceState(null, '', '/set-password');
    render(<SetPasswordForm />);
    expect(screen.getByRole('heading', { name: 'เปิดลิงก์จากอีเมลอีกครั้ง' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'ขอลิงก์ใหม่' })).toBeVisible();
    expect(screen.queryByLabelText('รหัสผ่านใหม่')).toBeNull();
  });
});
