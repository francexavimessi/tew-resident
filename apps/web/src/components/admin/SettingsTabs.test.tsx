import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from '@/test/fake-navigation';
import { fakeSettingsApi } from '@/test/settings-api';
import { makeSchedule } from '@/test/settings-fixtures';

import { SETTINGS_TABS, SettingsTabs } from './SettingsTabs';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
function open(address = '/admin/settings') {
  window.history.replaceState(null, '', address);
  render(
    <SettingsTabs
      settings={fake.server.saved}
      schedule={makeSchedule()}
      places={[]}
      fees={[]}
      tags={[]}
      amenities={[]}
      roomTypes={[]}
      serverNow={Date.parse('2026-12-24T04:30:00Z')}
    />,
  );
}
const nav = () => screen.getByRole('navigation', { name: 'หมวดการตั้งค่า' });
const go = (name: RegExp) => userEvent.click(within(nav()).getByRole('link', { name }));
const title = () => screen.getByRole('heading', { level: 2 });

beforeEach(() => {
  refresh.mockReset();
  fake = fakeSettingsApi();
  api.request.mockReset().mockImplementation(fake.apiRequest);
});

describe('SettingsTabs', () => {
  it.each(SETTINGS_TABS.map(({ id, label }) => [id, label] as const))(
    '?tab=%s shows %s, alone',
    (id, label) => {
      open(`/admin/settings?tab=${id}`);
      expect(title()).toHaveTextContent(label);
      expect(within(nav()).getByRole('link', { current: 'page' })).toHaveTextContent(label);
    },
  );

  it('begins with the dorm, also for a tab that does not exist', () => {
    open('/admin/settings?tab=x');
    expect(title()).toHaveTextContent('ข้อมูลหอ');
  });

  it('keeps what was typed while another tab is open, and says where it is', async () => {
    open();
    await userEvent.type(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ }), 'x');
    await go(/^บิล/);
    expect(window.location.search).toBe('?tab=bills');
    expect(title()).toHaveFocus();
    expect(screen.queryByRole('textbox', { name: /^ชื่อหอพัก/ })).toBeNull();
    expect(within(nav()).getByRole('link', { name: /^ข้อมูลหอ/ })).toHaveAccessibleName(/ยังไม่ได้บันทึก/);
    await go(/^ข้อมูลหอ/);
    expect(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ })).toHaveValue('หอพักตัวอย่างฟ้าใสx');
  });

  it('asks before the page is left with something unsaved, from any tab', async () => {
    open();
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(true);
    await userEvent.type(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ }), 'x');
    await go(/^บิล/);
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false);
  });

  it('reads the page again on coming back to it, but not while something is unsaved', async () => {
    open();
    const comeBack = () => fireEvent(document, new Event('visibilitychange'));
    const name = screen.getByRole('textbox', { name: /^ชื่อหอพัก/ });
    await userEvent.type(name, 'x');
    // A refresh that fails, or finds no session, would replace the page and what was typed.
    comeBack();
    expect(refresh).not.toHaveBeenCalled();
    await userEvent.type(name, '{Backspace}');
    comeBack();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('saves one tab without the other', async () => {
    open();
    await userEvent.type(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ }), 'x');
    await go(/^บิล/);
    const day = screen.getByRole('textbox', { name: /^วันครบกำหนด/ });
    await userEvent.clear(day);
    await userEvent.type(day, '7');
    await userEvent.click(screen.getByRole('button', { name: /^บันทึก/ }));
    expect(fake.sent()).toEqual([{ billDueDay: 7 }]);
    await go(/^ข้อมูลหอ/);
    expect(screen.getByRole('textbox', { name: /^ชื่อหอพัก/ })).toHaveValue('หอพักตัวอย่างฟ้าใสx');
  });
});
