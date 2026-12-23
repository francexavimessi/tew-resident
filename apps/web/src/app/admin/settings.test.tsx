import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { makeSchedule, makeSettings } from '@/test/settings-fixtures';

import SettingsPage from './settings/page';

const { apiGet, requirePageRole } = vi.hoisted(() => ({
  apiGet: vi.fn<(path: string, schema: unknown, options: unknown) => Promise<unknown>>(),
  requirePageRole: vi.fn(),
}));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, apiGet };
});
vi.mock('@/lib/auth', () => ({ requirePageRole }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

beforeEach(() => {
  requirePageRole.mockReset().mockResolvedValue({});
  apiGet.mockReset().mockImplementation((path) => {
    if (path === '/api/admin/settings') return Promise.resolve(makeSettings());
    return Promise.resolve(path.endsWith('/visit-schedule') ? makeSchedule() : []);
  });
});

describe('/admin/settings', () => {
  it('reads everything as the admin, and shows the dorm first', async () => {
    render(await SettingsPage());
    expect(
      apiGet.mock.calls.every(
        ([, , options]) => JSON.stringify(options) === '{"session":"account"}',
      ),
    ).toBe(true);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ตั้งค่า');
    expect(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ })).toHaveValue('หอพักตัวอย่างฟ้าใส');
  });

  it('asks nothing for somebody who is not an admin', async () => {
    requirePageRole.mockRejectedValue(new Error('forbidden'));
    await expect(SettingsPage()).rejects.toThrow('forbidden');
    expect(apiGet).not.toHaveBeenCalled();
  });
});
