import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';

import { LogoutButton } from './LogoutButton';

const { apiRequest, goTo } = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

beforeEach(() => {
  apiRequest.mockReset();
  goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});

describe('LogoutButton', () => {
  it('counts as signed out when the session had ended already', async () => {
    apiRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    render(<LogoutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'ออกจากระบบ' }));
    expect(goTo).toHaveBeenCalledWith('/login');
  });

  it('says so when it did not work: the person may leave a shared computer', async () => {
    apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้'));
    render(<LogoutButton />);
    await userEvent.click(screen.getByRole('button', { name: 'ออกจากระบบ' }));
    expect(screen.getByRole('alert')).toHaveTextContent('ยังไม่ได้ออกจากระบบ');
    expect(goTo).not.toHaveBeenCalled();
  });
});
