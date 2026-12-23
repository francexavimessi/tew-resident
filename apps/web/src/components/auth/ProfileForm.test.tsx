import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeMe } from '@/test/account-fixtures';

import { ProfileForm } from './ProfileForm';

const { apiRequest, refresh } = vi.hoisted(() => ({ apiRequest: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const name = () => screen.getByRole('textbox', { name: 'ชื่อ-นามสกุล' });
const phone = () => screen.getByRole('textbox', { name: 'เบอร์มือถือ' });
const save = () => screen.getByRole('button', { name: 'บันทึก' });

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue(makeMe());
  refresh.mockReset();
});

describe('ProfileForm', () => {
  it('saves name and phone, says so politely and refreshes the page around it', async () => {
    const user = userEvent.setup();
    render(<ProfileForm fullName="สมหญิง ใจดี" phone={null} />);
    expect(phone()).toHaveAttribute('inputmode', 'tel');
    expect(phone()).toHaveAttribute('autocomplete', 'tel');
    await user.type(phone(), '081-234 5678');
    await user.click(save());
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      '/api/me/profile',
      expect.objectContaining({ body: { fullName: 'สมหญิง ใจดี', phone: '0812345678' } }),
    );
    expect(screen.getByText('บันทึกแล้ว').closest('[role=status]')).not.toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('removes the phone when it is emptied', async () => {
    const user = userEvent.setup();
    render(<ProfileForm fullName="ก" phone="0812345678" />);
    await user.clear(phone());
    await user.click(save());
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      '/api/me/profile',
      expect.objectContaining({ body: { fullName: 'ก', phone: null } }),
    );
  });

  it('shows Thai messages at the fields, and takes "saved" away', async () => {
    const user = userEvent.setup();
    render(<ProfileForm fullName="ก" phone={null} />);
    await user.click(save());
    await user.clear(name());
    await user.type(phone(), '12');
    await user.click(save());
    expect(name()).toHaveAccessibleDescription('กรุณากรอกชื่อ');
    expect(phone()).toHaveAccessibleDescription(/เบอร์มือถือ 10 หลัก/);
    expect(screen.queryByText('บันทึกแล้ว')).toBeNull();
  });

  it('shows an error that belongs to no field above the form', async () => {
    apiRequest.mockRejectedValue(
      new ApiError(400, 'VALIDATION', 'ข้อมูลไม่ถูกต้อง', { root: 'ไม่มีข้อมูลที่จะบันทึก' }),
    );
    const user = userEvent.setup();
    render(<ProfileForm fullName="ก" phone={null} />);
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('ไม่มีข้อมูลที่จะบันทึก');
  });
});
