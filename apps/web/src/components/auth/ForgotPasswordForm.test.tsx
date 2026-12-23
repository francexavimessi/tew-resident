import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';

import { ForgotPasswordForm } from './ForgotPasswordForm';

const apiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const email = () => screen.getByRole('textbox', { name: 'อีเมล' });

async function ask(address: string) {
  const user = userEvent.setup();
  await user.type(email(), address);
  await user.click(screen.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่าน' }));
  return user;
}

beforeEach(() => {
  apiRequest.mockReset().mockResolvedValue(null);
});

describe('ForgotPasswordForm', () => {
  it('answers in the same words for every email, and never repeats the address (R16)', async () => {
    const pages = [];
    for (const address of ['known@example.com', 'nobody@example.org']) {
      const { container, unmount } = render(<ForgotPasswordForm />);
      await ask(address);
      expect(screen.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toHaveFocus();
      expect(container).toHaveTextContent('ถ้าอีเมลนี้มีบัญชีอยู่');
      expect(container).toHaveTextContent('30 นาที');
      expect(container).not.toHaveTextContent(address);
      expect(container).not.toHaveTextContent('กรอกอีเมล');
      pages.push(container.textContent);
      unmount();
    }
    expect(pages[0]).toBe(pages[1]);
  });

  it('can be sent again from the answer', async () => {
    render(<ForgotPasswordForm />);
    const user = await ask('known@example.com');
    await user.click(screen.getByRole('button', { name: 'ส่งอีกครั้งหรือใช้อีเมลอื่น' }));
    expect(email()).toHaveFocus();
  });

  it('refuses something that is not an email, in Thai', async () => {
    render(<ForgotPasswordForm />);
    await ask('not-an-email');
    expect(email()).toHaveAccessibleDescription(/กรุณากรอกอีเมลให้ถูกต้อง/);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('says how long to wait when asked too often', async () => {
    apiRequest.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'บ่อยเกินไป', undefined, 45));
    render(<ForgotPasswordForm />);
    await ask('known@example.com');
    expect(screen.getByRole('alert')).toHaveTextContent('ลองใหม่ได้ในอีกประมาณ 45 วินาที');
  });
});
