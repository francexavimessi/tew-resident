import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { fakeSettingsApi } from '@/test/settings-api';
import type { makeSettings } from '@/test/settings-fixtures';

import { NotificationSettingsForm } from './NotificationSettingsForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
let answer: () => Promise<unknown>;
function open(overrides: Parameters<typeof makeSettings>[0] = {}) {
  fake = fakeSettingsApi(overrides);
  api.request.mockImplementation((method: string, path: string, options: object) =>
    path.endsWith('/test-email') ? answer() : fake.apiRequest(method, path, options),
  );
  render(
    <SettingsProvider settings={fake.server.saved}>
      <NotificationSettingsForm />
    </SettingsProvider>,
  );
}
const test = () => screen.getByRole('button', { name: 'ทดสอบส่งอีเมล' });
const TO = 'admin@example.test';
const tests = () =>
  api.request.mock.calls.filter(([, path]) => String(path).endsWith('test-email'));

beforeEach(() => {
  api.request.mockReset();
  answer = () => Promise.resolve({ sent: true, to: TO, message: null, detail: null });
});

describe('NotificationSettingsForm (R11, R14)', () => {
  it('says at once that the test was sent, and where to', async () => {
    open();
    await userEvent.click(test());
    expect(await screen.findByText(/^ส่งสำเร็จ/)).toHaveTextContent(TO);
    expect(tests()).toHaveLength(1);
  });

  it('says why it was not sent', async () => {
    answer = () =>
      Promise.resolve({
        sent: false,
        to: TO,
        message: 'เซิร์ฟเวอร์อีเมลไม่ยอมรับชื่อผู้ใช้หรือรหัสผ่าน',
        detail: 'SMTP EAUTH 535 (AUTH PLAIN)',
      });
    open();
    await userEvent.click(test());
    expect(await screen.findByText(/^ส่งไม่สำเร็จ/)).toBeInTheDocument();
    expect(screen.getByText(/ไม่ยอมรับชื่อผู้ใช้/)).toBeInTheDocument();
    expect(screen.getByText(/EAUTH 535/)).toBeInTheDocument();
  });

  it('without an answer does not claim either', async () => {
    answer = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    open();
    await userEvent.click(test());
    expect(await screen.findByRole('alert')).toHaveTextContent('ตรวจกล่องจดหมาย');
    expect(tests()).toHaveLength(1);
  });

  it('says how long to wait after too many tests', async () => {
    answer = () => Promise.reject(new ApiError(429, 'RATE_LIMITED', 'ส่งบ่อยเกินไป', undefined, 600));
    open();
    await userEvent.click(test());
    expect(await screen.findByRole('alert')).toHaveTextContent('10 นาที');
  });

  it('tests the saved address only', async () => {
    open();
    await userEvent.type(screen.getByRole('textbox', { name: /^อีเมลรับแจ้งเตือน/ }), 'x');
    expect(test()).toBeDisabled();
    expect(screen.getByText(/บันทึกอีเมลก่อน/)).toBeInTheDocument();
  });

  it('cannot test without an address', () => {
    open({ adminNotifyEmail: null });
    expect(test()).toBeDisabled();
  });

  it('tells of emails that failed, and of a server without email', () => {
    open({ mail: { isConfigured: false, failedLast24Hours: 3 } });
    expect(screen.getByText(/ส่งไม่สำเร็จ 3 ฉบับ/)).toBeInTheDocument();
    expect(screen.getByText(/ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล/)).toBeInTheDocument();
  });
});
