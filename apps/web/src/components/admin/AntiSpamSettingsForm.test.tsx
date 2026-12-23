import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSettingsApi } from '@/test/settings-api';

import { AntiSpamSettingsForm } from './AntiSpamSettingsForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
const field = () => screen.getByRole('textbox', { name: /^คำขอจองต่อวัน/ });
async function saveAs(typed: string) {
  await userEvent.clear(field());
  await userEvent.type(field(), typed);
  await userEvent.click(screen.getByRole('button', { name: 'บันทึกการกันจองเล่น' }));
}

beforeEach(() => {
  fake = fakeSettingsApi();
  api.request.mockReset().mockImplementation(fake.apiRequest);
  render(
    <SettingsProvider settings={fake.server.saved}>
      <AntiSpamSettingsForm />
    </SettingsProvider>,
  );
});

describe('AntiSpamSettingsForm (AC-51)', () => {
  it.each(['0', '21'])('refuses %s requests a day, in Thai', async (typed) => {
    await saveAs(typed);
    expect(field()).toHaveAccessibleDescription(/ต้องเป็นจำนวนเต็ม 1–20 ครั้ง/);
    expect(fake.sent()).toEqual([]);
  });

  it.each([1, 20])('saves %i', async (count) => {
    await saveAs(String(count));
    expect(fake.sent()).toEqual([{ bookingRequestsPerDay: count }]);
  });
});
