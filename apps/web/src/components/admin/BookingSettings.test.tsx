import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSettingsApi } from '@/test/settings-api';

import { BillingSettingsForm } from './BillingSettingsForm';
import { BookingSettingsForm } from './BookingSettingsForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

let fake: ReturnType<typeof fakeSettingsApi>;
const box = (name: RegExp) => screen.getByRole('textbox', { name });
async function type(name: RegExp, text: string) {
  await userEvent.clear(box(name));
  await userEvent.type(box(name), text);
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  fake = fakeSettingsApi();
  api.request.mockReset().mockImplementation(fake.apiRequest);
});

describe('BookingSettingsForm (AC-52)', () => {
  beforeEach(() => {
    render(
      <SettingsProvider settings={fake.server.saved}>
        <BookingSettingsForm />
      </SettingsProvider>,
    );
  });
  const slip = () => screen.getByRole('checkbox', { name: 'บังคับแนบสลิปมัดจำ' });

  it('switches the slip on and off', async () => {
    await userEvent.click(slip());
    await press('บันทึกการจอง');
    await userEvent.click(slip());
    await press('บันทึกการจอง');
    expect(fake.sent()).toEqual([{ requireDepositSlip: true }, { requireDepositSlip: false }]);
  });

  it('warns beside the switch that visitors do not see the account in the form', () => {
    expect(slip()).toHaveAccessibleDescription(/ไม่แสดงเลขบัญชี/);
  });

  it.each(['0', '169', '1.5', 'สอง', ''])('refuses %s hours', async (typed) => {
    await userEvent.clear(box(/^เวลาที่กันห้องไว้/));
    if (typed) await userEvent.type(box(/^เวลาที่กันห้องไว้/), typed);
    await press('บันทึกการจอง');
    expect(box(/^เวลาที่กันห้องไว้/)).toHaveAccessibleDescription(/1–168 ชั่วโมง/);
    expect(fake.sent()).toEqual([]);
  });
});

describe('BillingSettingsForm', () => {
  beforeEach(() => {
    render(
      <SettingsProvider settings={fake.server.saved}>
        <BillingSettingsForm />
      </SettingsProvider>,
    );
  });

  it('takes baht, and sends satang without rounding errors', async () => {
    expect(box(/^ค่าน้ำ/)).toHaveValue('18');
    await type(/^ค่าน้ำ/, '19.99');
    await type(/^ค่าไฟ/, '8.7');
    await press('บันทึกค่าน้ำ ค่าไฟ และบิล');
    expect(fake.sent()).toEqual([{ waterRateSatang: 1999, electricRateSatang: 870 }]);
    expect(box(/^ค่าไฟ/)).toHaveValue('8.70');
  });

  it.each(['100.01', '-1', '1.234', 'สิบ'])(
    'refuses a rate of %s, and speaks of baht',
    async (typed) => {
      await type(/^ค่าน้ำ/, typed);
      await press('บันทึกค่าน้ำ ค่าไฟ และบิล');
      expect(box(/^ค่าน้ำ/)).toHaveAccessibleDescription(/0–100 บาท/);
      expect(fake.sent()).toEqual([]);
    },
  );

  it('refuses a day that not every month has', async () => {
    await type(/^วันออกบิล/, '29');
    await press('บันทึกค่าน้ำ ค่าไฟ และบิล');
    expect(box(/^วันออกบิล/)).toHaveAccessibleDescription(/1–28/);
  });
});
