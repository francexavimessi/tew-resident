import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LeaveGuard } from '@/components/admin/LeaveGuard';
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

  describe('while something on the page is unsaved', () => {
    const question = () => screen.queryByRole('dialog', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
    const answer = (name: string) => userEvent.click(screen.getByRole('button', { name }));
    const isGuarded = () => !fireEvent(window, new Event('beforeunload', { cancelable: true }));
    beforeEach(async () => {
      apiRequest.mockResolvedValue(null);
      render(
        <>
          <LogoutButton />
          <LeaveGuard isActive />
        </>,
      );
      await answer('ออกจากระบบ');
    });

    it('asks before the session ends, and keeps it when told to stay', async () => {
      expect(question()).toBeInTheDocument();
      expect(apiRequest).not.toHaveBeenCalled();
      await answer('อยู่หน้านี้ต่อ');
      expect(question()).toBeNull();
      expect(apiRequest).not.toHaveBeenCalled();
      expect(goTo).not.toHaveBeenCalled();
      expect(isGuarded()).toBe(true);
      // And it asks again the next time.
      await answer('ออกจากระบบ');
      expect(question()).toBeInTheDocument();
    });

    it('logs out when told to leave, and the browser does not ask a second time', async () => {
      await answer('ออกโดยไม่บันทึก');
      expect(apiRequest).toHaveBeenCalledOnce();
      expect(goTo).toHaveBeenCalledWith('/login');
      expect(isGuarded()).toBe(false);
    });

    it('says so in the question when it did not work, and still guards the page', async () => {
      apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้'));
      await answer('ออกโดยไม่บันทึก');
      expect(await within(question()!).findByRole('alert')).toHaveTextContent('ยังไม่ได้ออกจากระบบ');
      expect(goTo).not.toHaveBeenCalled();
      await waitFor(() => expect(isGuarded()).toBe(true));
      await answer('อยู่หน้านี้ต่อ');
      expect(question()).toBeNull();
    });
  });
});
