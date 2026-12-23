import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeMe } from '@/test/account-fixtures';

import { ChangePasswordForm } from './ChangePasswordForm';

const { apiRequest, goTo } = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

const props = { email: 'a@example.com', role: 'RESIDENT', leaveFor: null } as const;
const current = () => screen.getByLabelText('รหัสผ่านปัจจุบัน');
const next = () => screen.getByLabelText('รหัสผ่านใหม่');
const again = () => screen.getByLabelText('รหัสผ่านใหม่อีกครั้ง');

async function change(old: string, password: string, repeated = password) {
  const user = userEvent.setup();
  for (const [field, text] of [
    [current(), old],
    [next(), password],
    [again(), repeated],
  ] as const) {
    await user.clear(field);
    await user.type(field, text);
  }
  await user.click(screen.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' }));
}

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue(makeMe());
  goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});

describe('ChangePasswordForm', () => {
  it('tells password managers which is which, and whose', () => {
    const { container } = render(<ChangePasswordForm {...props} />);
    expect(current()).toHaveAttribute('autocomplete', 'current-password');
    expect(next()).toHaveAttribute('autocomplete', 'new-password');
    expect(again()).toHaveAttribute('autocomplete', 'new-password');
    expect(container.querySelector('input[autocomplete=username]')).toHaveValue('a@example.com');
  });

  it('changes it and says so, still signed in', async () => {
    render(<ChangePasswordForm {...props} />);
    await change('old password', 'new password');
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/me/password',
      expect.objectContaining({
        body: { currentPassword: 'old password', newPassword: 'new password' },
      }),
    );
    expect(screen.getByRole('heading', { name: 'เปลี่ยนรหัสผ่านแล้ว' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'กลับไปที่บัญชีของฉัน' })).toHaveAttribute(
      'href',
      '/my/account',
    );
  });

  it('goes on to the page that was waiting after a forced change', async () => {
    render(<ChangePasswordForm {...props} leaveFor="/admin/rooms" />);
    await change('old password', 'new password');
    expect(goTo).toHaveBeenCalledWith('/admin/rooms');
  });

  it('checks both new passwords, and that it is a new one', async () => {
    render(<ChangePasswordForm {...props} />);
    await change('old password', 'new password', 'new passwort');
    expect(again()).toHaveAccessibleDescription('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    await change('old password', 'old password');
    expect(next()).toHaveAccessibleDescription(/ต้องไม่ซ้ำกับรหัสเดิม/);
    await change('old password', '1234567');
    expect(next()).toHaveAccessibleDescription(/อย่างน้อย 8 ตัวอักษร/);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('asks an admin for 12 characters', async () => {
    render(<ChangePasswordForm {...props} role="ADMIN" />);
    expect(next()).toHaveAccessibleDescription(/อย่างน้อย 12 ตัวอักษร/);
    await change('old password', '12345678901');
    expect(next()).toBeInvalid();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('puts "wrong password" at the current one', async () => {
    apiRequest.mockRejectedValue(
      new ApiError(400, 'VALIDATION', 'ข้อมูลไม่ถูกต้อง', {
        currentPassword: 'รหัสผ่านปัจจุบันไม่ถูกต้อง',
      }),
    );
    render(<ChangePasswordForm {...props} />);
    await change('wrong', 'new password');
    expect(current()).toHaveAccessibleDescription('รหัสผ่านปัจจุบันไม่ถูกต้อง');
    expect(current()).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers to sign in again when the session has ended meanwhile', async () => {
    window.history.replaceState(null, '', '/change-password');
    apiRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ'));
    render(<ChangePasswordForm {...props} />);
    await change('old password', 'new password');
    expect(screen.getByRole('alert')).toHaveTextContent('หมดเวลาการเข้าสู่ระบบ');
    expect(screen.getByRole('link', { name: 'เข้าสู่ระบบอีกครั้ง' })).toHaveAttribute(
      'href',
      '/login?next=/change-password',
    );
  });
});
