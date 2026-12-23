import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSettingsApi } from '@/test/settings-api';

import { DormProfileForm } from './DormProfileForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
const box = (name: RegExp) => screen.getByRole('textbox', { name });
async function type(name: RegExp, text: string) {
  await userEvent.clear(box(name));
  if (text) await userEvent.type(box(name), text);
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลหอพัก' }));

beforeEach(() => {
  fake = fakeSettingsApi();
  api.request.mockReset().mockImplementation(fake.apiRequest);
  render(
    <SettingsProvider settings={fake.server.saved}>
      <DormProfileForm />
    </SettingsProvider>,
  );
});

describe('DormProfileForm (AC-31)', () => {
  it('takes the position as Google Maps copies it', async () => {
    expect(box(/^พิกัด/)).toHaveValue('13.816, 100.56');
    await type(/^พิกัด/, '13.7563309, 100.5017651');
    await save();
    expect(fake.sent()).toEqual([{ geoLat: 13.756331, geoLng: 100.501765 }]);
  });

  it('clears the position, both numbers at once', async () => {
    await type(/^พิกัด/, '');
    await save();
    expect(fake.sent()).toEqual([{ geoLat: null, geoLng: null }]);
  });

  it.each(['13.7', 'กรุงเทพ', '100.5, 13.7', '13.7, 200'])(
    'refuses the position %s',
    async (typed) => {
      await type(/^พิกัด/, typed);
      await save();
      expect(box(/^พิกัด/)).toHaveAccessibleDescription(/ละติจูด/);
      expect(fake.sent()).toEqual([]);
    },
  );

  it('explains in Thai what is wrong with a field', async () => {
    await type(/^รหัสไปรษณีย์/, '109');
    await type(/^ลิงก์แผนที่/, 'maps.example.com');
    await type(/^LINE/, 'ไลน์หอ');
    await save();
    expect(box(/^รหัสไปรษณีย์/)).toHaveAccessibleDescription(/5 หลัก/);
    expect(box(/^ลิงก์แผนที่/)).toHaveAccessibleDescription(/https:/);
    expect(box(/^LINE/)).toHaveAccessibleDescription(/LINE ID/);
    expect(fake.sent()).toEqual([]);
  });
});
