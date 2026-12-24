import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { refresh } from '@/test/fake-navigation';
import { fakeSettingsApi } from '@/test/settings-api';
import { makeSettings } from '@/test/settings-fixtures';

import { DormProfileForm } from './DormProfileForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
const page = (settings = makeSettings()) => (
  <SettingsProvider settings={settings}>
    <DormProfileForm />
  </SettingsProvider>
);
const box = (name: RegExp) => screen.getByRole('textbox', { name });
const save = () => userEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลหอพัก' }));
async function retype(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  await userEvent.type(field, text);
}
const isUnsaved = () => screen.queryByText('มีการแก้ไขที่ยังไม่ได้บันทึก') !== null;

beforeEach(() => {
  refresh.mockReset();
  fake = fakeSettingsApi();
  api.request.mockReset().mockImplementation(fake.apiRequest);
});

describe('SettingsForm', () => {
  it('sends only what was changed, says so and is saved then', async () => {
    render(page());
    expect(isUnsaved()).toBe(false);
    await retype(box(/^ชื่อหอพัก/), 'หอใหม่');
    expect(isUnsaved()).toBe(true);
    await save();
    expect(fake.sent()).toEqual([{ dormName: 'หอใหม่' }]);
    expect(await screen.findByText('บันทึกข้อมูลหอพักแล้ว')).toBeInTheDocument();
    expect(isUnsaved()).toBe(false);
    expect(refresh).toHaveBeenCalled();
  });

  it('shows a number the way it was saved', async () => {
    render(page());
    await retype(box(/^เบอร์โทร/), '02-111-1111');
    await save();
    expect(box(/^เบอร์โทร/)).toHaveValue('021111111');
    expect(isUnsaved()).toBe(false);
  });

  it('knows when a change was taken back by hand, or with the button', async () => {
    render(page());
    await userEvent.type(box(/^ชื่อหอพัก/), 'x');
    await userEvent.type(box(/^ชื่อหอพัก/), '{Backspace}');
    expect(isUnsaved()).toBe(false);
    await userEvent.clear(box(/^ชื่อหอพัก/));
    await save();
    expect(box(/^ชื่อหอพัก/)).toHaveAccessibleDescription(/กรุณากรอก/);
    await userEvent.click(screen.getByRole('button', { name: 'ยกเลิกการแก้ไข' }));
    expect(box(/^ชื่อหอพัก/)).toHaveValue('หอพักตัวอย่างฟ้าใส');
    expect(box(/^ชื่อหอพัก/)).not.toHaveAccessibleDescription(/กรุณากรอก/);
    expect(isUnsaved()).toBe(false);
  });

  it('takes over newer settings, but never what is being typed', () => {
    const { rerender } = render(page());
    rerender(page(makeSettings({ tagline: 'ใหม่จากอีกคน' })));
    expect(box(/^คำโปรย/)).toHaveValue('ใหม่จากอีกคน');
  });

  it('keeps what is being typed when newer settings arrive', async () => {
    const { rerender } = render(page());
    await retype(box(/^คำโปรย/), 'ของฉัน');
    rerender(page(makeSettings({ tagline: 'ใหม่จากอีกคน' })));
    expect(box(/^คำโปรย/)).toHaveValue('ของฉัน');
    expect(isUnsaved()).toBe(true);
  });

  it('keeps what is typed while it is being saved', async () => {
    let answer = () => {};
    api.request.mockImplementation((method: string, path: string, options: { body?: object }) =>
      method === 'GET'
        ? fake.apiRequest(method, path, options)
        : new Promise((resolve) => {
            answer = () => resolve(fake.apiRequest(method, path, options));
          }),
    );
    render(page());
    await retype(box(/^ชื่อหอพัก/), 'หอใหม่');
    await save();
    await userEvent.type(box(/^ชื่อหอพัก/), ' จริง ๆ');
    await act(async () => {
      answer();
      await Promise.resolve();
    });
    expect(await screen.findByText('บันทึกข้อมูลหอพักแล้ว')).toBeInTheDocument();
    expect(box(/^ชื่อหอพัก/)).toHaveValue('หอใหม่ จริง ๆ');
    expect(isUnsaved()).toBe(true);
  });

  it('never takes what another admin saved meanwhile for an edit of its own', async () => {
    let answer = () => {};
    const slow = (method: string, path: string, options: { body?: object }) =>
      method === 'GET'
        ? fake.apiRequest(method, path, options)
        : new Promise((resolve) => {
            answer = () => resolve(fake.apiRequest(method, path, options));
          });
    api.request.mockImplementation(slow);
    render(page());
    await retype(box(/^ชื่อหอพัก/), 'หอใหม่');
    await save();
    fake.server.saved = { ...fake.server.saved, tagline: 'ของอีกคน' };
    await userEvent.type(box(/^ชื่อหอพัก/), 'x');
    await act(async () => {
      answer();
      await Promise.resolve();
    });
    expect(box(/^คำโปรย/)).toHaveValue('ของอีกคน');
    api.request.mockImplementation(fake.apiRequest);
    await save();
    expect(fake.sent()).toEqual([{ dormName: 'หอใหม่' }, { dormName: 'หอใหม่x' }]);
  });

  it('does not leave the last success beside a failure', async () => {
    render(page());
    await retype(box(/^ชื่อหอพัก/), 'หอใหม่');
    await save();
    expect(await screen.findByText('บันทึกข้อมูลหอพักแล้ว')).toBeInTheDocument();
    api.request.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    await userEvent.type(box(/^ชื่อหอพัก/), 'x');
    await save();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('บันทึกข้อมูลหอพักแล้ว')).toBeNull();
  });

  it('keeps what was typed when it cannot be saved', async () => {
    api.request.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    render(page());
    await retype(box(/^ชื่อหอพัก/), 'หอใหม่');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อไม่ได้');
    expect(box(/^ชื่อหอพัก/)).toHaveValue('หอใหม่');
    expect(isUnsaved()).toBe(true);
  });

  describe('when another admin has changed the same field', () => {
    beforeEach(async () => {
      render(page());
      fake.server.saved = makeSettings({ dormName: 'ของอีกคน', tagline: 'ใหม่ด้วย' });
      await retype(box(/^ชื่อหอพัก/), 'ของฉัน');
      await save();
    });
    const conflict = () => screen.getByRole('alert');
    const mine = () =>
      userEvent.click(within(conflict()).getByRole('button', { name: 'บันทึกของฉันแทน' }));

    it('saves nothing, and shows what is there', () => {
      expect(fake.sent()).toEqual([]);
      expect(conflict()).toHaveTextContent('ชื่อหอพัก: ของอีกคน');
      expect(conflict()).toHaveFocus();
      expect(box(/^ชื่อหอพัก/)).toHaveValue('ของฉัน');
    });

    it('saves mine when told to', async () => {
      await mine();
      expect(fake.sent()).toEqual([{ dormName: 'ของฉัน' }]);
      // And leaves alone what only the other admin has changed.
      expect(box(/^คำโปรย/)).toHaveValue('ใหม่ด้วย');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(isUnsaved()).toBe(false);
    });

    it('saves what is typed now, not what was sent before the question', async () => {
      await userEvent.type(box(/^ชื่อหอพัก/), ' แก้แล้ว');
      await retype(box(/^เบอร์โทร/), '02-111-1111');
      await mine();
      expect(fake.sent()).toEqual([{ dormName: 'ของฉัน แก้แล้ว', contactPhone: '021111111' }]);
      expect(box(/^ชื่อหอพัก/)).toHaveValue('ของฉัน แก้แล้ว');
      expect(box(/^คำโปรย/)).toHaveValue('ใหม่ด้วย');
      expect(isUnsaved()).toBe(false);
    });

    it('checks what is typed now, and keeps the question until it can be saved', async () => {
      await userEvent.clear(box(/^ชื่อหอพัก/));
      await mine();
      expect(fake.sent()).toEqual([]);
      expect(box(/^ชื่อหอพัก/)).toHaveAccessibleDescription(/กรุณากรอก/);
      await userEvent.type(box(/^ชื่อหอพัก/), 'ถูกแล้ว');
      await mine();
      expect(fake.sent()).toEqual([{ dormName: 'ถูกแล้ว' }]);
    });

    it('saves the old value over theirs when that is what the field says now', async () => {
      await retype(box(/^ชื่อหอพัก/), 'หอพักตัวอย่างฟ้าใส');
      await mine();
      expect(fake.sent()).toEqual([{ dormName: 'หอพักตัวอย่างฟ้าใส' }]);
    });

    it('asks again before it overwrites a field that the question did not name', async () => {
      await retype(box(/^คำโปรย/), 'คำโปรยของฉัน');
      await mine();
      expect(fake.sent()).toEqual([]);
      expect(conflict()).toHaveTextContent('คำโปรย: ใหม่ด้วย');
      await mine();
      expect(fake.sent()).toEqual([{ dormName: 'ของฉัน', tagline: 'คำโปรยของฉัน' }]);
    });

    it('takes theirs when told to', async () => {
      await userEvent.click(within(conflict()).getByRole('button', { name: /^ใช้ค่าล่าสุด/ }));
      expect(fake.sent()).toEqual([]);
      expect(box(/^ชื่อหอพัก/)).toHaveValue('ของอีกคน');
      expect(isUnsaved()).toBe(false);
    });
  });
});
