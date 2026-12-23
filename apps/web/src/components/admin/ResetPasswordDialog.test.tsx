import type { User } from '@tew-resident/shared/schemas/users';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { uuid } from '@/test/admin-fixtures';
import { refresh } from '@/test/fake-navigation';
import { makeUser } from '@/test/settings-fixtures';

import { UserSearch } from './UserSearch';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const PASSWORD = 'made-up-Temp-1234';
const user = makeUser();
const dialog = () => screen.getByRole('dialog');
const pressIn = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }));

async function openReset(of: User = user) {
  render(
    <UserSearch
      list={{ items: [of], page: 1, pageSize: 20, total: 1 }}
      q=""
      role={undefined}
      ownId={uuid(700)}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: of.fullName }));
  await pressIn('รีเซ็ตรหัสผ่าน');
}

beforeEach(() => {
  refresh.mockReset();
  window.history.replaceState(null, '', '/admin/users');
  window.sessionStorage.clear();
  window.localStorage.clear();
  api.request.mockReset().mockResolvedValue({ temporaryPassword: PASSWORD });
});

describe('ResetPasswordDialog (AC-33)', () => {
  it('says what happens before it does anything', async () => {
    await openReset();
    expect(dialog()).toHaveTextContent('รหัสผ่านเดิมจะใช้ไม่ได้ทันที');
    expect(api.request).not.toHaveBeenCalled();
  });

  it('shows the password once, with a copy button, and nowhere else', async () => {
    const log = vi.spyOn(console, 'log');
    await openReset();
    const title = document.title;
    await pressIn('รีเซ็ตรหัสผ่าน');
    expect(api.request).toHaveBeenCalledExactlyOnceWith(
      'POST',
      `/api/admin/users/${user.id}/reset-password`,
      expect.anything(),
    );
    expect(within(dialog()).getByText(PASSWORD)).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('แสดงครั้งเดียว');

    const clipboard = userEvent.setup();
    await clipboard.click(within(dialog()).getByRole('button', { name: 'คัดลอกรหัสผ่านชั่วคราว' }));
    expect(await window.navigator.clipboard.readText()).toBe(PASSWORD);

    expect(window.location.href).not.toContain(PASSWORD);
    expect(JSON.stringify([window.history.state, { ...sessionStorage }, { ...localStorage }]))
      .not //
      .toContain(PASSWORD);
    expect(document.title).toBe(title);
    expect(log).not.toHaveBeenCalled();

    await pressIn('ส่งให้แล้ว ปิดหน้าต่าง');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(refresh).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: user.fullName }));
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it('does not close by accident, nor lose the password without a word', async () => {
    await openReset();
    await pressIn('รีเซ็ตรหัสผ่าน');
    await userEvent.keyboard('{Escape}');
    expect(dialog()).toHaveTextContent('จะไม่เห็นรหัสผ่านนี้อีก');
    expect(within(dialog()).getByText(PASSWORD)).toBeInTheDocument();
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false);
  });

  it('is gone from a page that the browser keeps for Back', async () => {
    await openReset();
    await pressIn('รีเซ็ตรหัสผ่าน');
    fireEvent(window, new Event('pagehide'));
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it('says so when the answer is lost, and lets the admin reset again', async () => {
    api.request.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    await openReset();
    await pressIn('รีเซ็ตรหัสผ่าน');
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('รหัสผ่านเดิมอาจใช้ไม่ได้แล้ว');
    expect(api.request).toHaveBeenCalledOnce();
    await pressIn('รีเซ็ตรหัสผ่าน');
    expect(within(dialog()).getByText(PASSWORD)).toBeInTheDocument();
  });

  it('shows why the server refused', async () => {
    api.request.mockRejectedValue(
      new ApiError(409, 'INVALID_TRANSITION', 'บัญชีนี้ปิดอยู่ กรุณาเปิดบัญชีก่อนรีเซ็ตรหัสผ่าน'),
    );
    await openReset();
    await pressIn('รีเซ็ตรหัสผ่าน');
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('กรุณาเปิดบัญชีก่อน');
  });
});
