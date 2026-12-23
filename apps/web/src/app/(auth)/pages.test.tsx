import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { makeMe } from '@/test/account-fixtures';

import ChangePasswordPage from './change-password/page';
import LoginPage from './login/page';

const auth = vi.hoisted(() => ({ getCurrentUser: vi.fn(), requireSession: vi.fn() }));
vi.mock('@/lib/auth', () => auth);
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));

const query = (next?: string | string[]) => ({
  searchParams: Promise.resolve(next === undefined ? {} : { next }),
});

beforeEach(() => {
  auth.getCurrentUser.mockReset().mockResolvedValue(null);
  auth.requireSession.mockReset().mockResolvedValue(makeMe());
});

describe('/login', () => {
  it('explains where accounts come from, and links what needs none (AC-7)', async () => {
    render(await LoginPage(query()));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('เข้าสู่ระบบ');
    expect(screen.getByText('บัญชีผู้อาศัยสร้างให้ตอนเข้าพัก — จองหรือนัดดูห้องได้โดยไม่ต้องมีบัญชี')).toBeVisible();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(
      expect.arrayContaining(['/forgot-password', '/my/bookings', '/rooms']),
    );
    expect(screen.queryByText(/สมัคร/)).toBeNull();
  });

  it('sends someone who is signed in on their way', async () => {
    auth.getCurrentUser.mockResolvedValue(makeMe());
    await expect(LoginPage(query())).rejects.toThrow('REDIRECT /resident');
    await expect(LoginPage(query('/my/account'))).rejects.toThrow('REDIRECT /my/account');
    await expect(LoginPage(query('//evil.com'))).rejects.toThrow('REDIRECT /resident');
    await expect(LoginPage(query(['/my/account', '/x']))).rejects.toThrow('REDIRECT /resident');
  });

  it('has them change a temporary password first', async () => {
    auth.getCurrentUser.mockResolvedValue(makeMe({ mustChangePassword: true }));
    await expect(LoginPage(query('/my/account'))).rejects.toThrow(
      'REDIRECT /change-password?next=/my/account',
    );
  });

  it('still shows the form when the API cannot say who it is', async () => {
    auth.getCurrentUser.mockRejectedValue(new Error('connect ECONNREFUSED'));
    render(await LoginPage(query()));
    expect(screen.getByLabelText('รหัสผ่าน')).toBeVisible();
  });
});

describe('/change-password', () => {
  it('says why, when the password is a temporary one', async () => {
    auth.requireSession.mockResolvedValue(makeMe({ mustChangePassword: true }));
    render(await ChangePasswordPage(query()));
    expect(screen.getByText(/ตั้งรหัสผ่านของคุณเองก่อนใช้งานต่อ/)).toBeVisible();
  });

  it('says nothing of the kind when it is their own choice', async () => {
    render(await ChangePasswordPage(query()));
    expect(screen.queryByText(/ก่อนใช้งานต่อ/)).toBeNull();
  });
});
