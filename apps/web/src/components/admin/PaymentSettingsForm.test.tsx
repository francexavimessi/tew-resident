import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSettingsApi } from '@/test/settings-api';
import type { makeSettings } from '@/test/settings-fixtures';

import { PaymentSettingsForm } from './PaymentSettingsForm';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const SAVED = {
  paymentAccountName: 'หอพักทดสอบ',
  paymentBankName: 'ธนาคารทดสอบ',
  paymentAccountNumber: '123-4-56789-0',
  promptpayId: '0812345678',
};
const QR = '/api/files/33333333-3333-4333-8333-333333333333';
let fake: ReturnType<typeof fakeSettingsApi>;
function open(overrides: Parameters<typeof makeSettings>[0] = {}) {
  fake = fakeSettingsApi(overrides);
  api.request.mockReset().mockImplementation(fake.apiRequest);
  render(
    <SettingsProvider settings={fake.server.saved}>
      <PaymentSettingsForm />
    </SettingsProvider>,
  );
}
const box = (name: RegExp) => screen.getByRole('textbox', { name });
async function type(name: RegExp, text: string) {
  await userEvent.clear(box(name));
  if (text) await userEvent.type(box(name), text);
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'บันทึกบัญชีรับโอน' }));
const preview = () => screen.getByRole('region', { name: 'ที่ลูกค้าเห็นตอนนี้' });
const dialog = () => screen.getByRole('dialog');

beforeEach(() => {
  api.request.mockReset();
});

describe('PaymentSettingsForm (AC-44)', () => {
  it.each(['081234567', '12345', '08-1234-567x'])(
    'refuses the PromptPay %s, in Thai',
    async (typed) => {
      open();
      await type(/^พร้อมเพย์/, typed);
      await save();
      expect(box(/^พร้อมเพย์/)).toHaveAccessibleDescription(/พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก/);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(fake.sent()).toEqual([]);
    },
  );

  it('shows the old and the new number once more before it saves', async () => {
    open(SAVED);
    await type(/^เลขบัญชี/, '999-9-99999-9');
    await save();
    expect(fake.sent()).toEqual([]);
    expect(dialog()).toHaveTextContent('123-4-56789-0');
    expect(dialog()).toHaveTextContent('999-9-99999-9');
    expect(dialog()).not.toHaveTextContent('081-234-5678');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'กลับไปแก้' }));
    expect(box(/^เลขบัญชี/)).toHaveValue('999-9-99999-9');
    expect(fake.sent()).toEqual([]);

    await save();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ถูกต้อง บันทึก' }));
    expect(fake.sent()).toEqual([{ paymentAccountNumber: '999-9-99999-9' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(preview()).toHaveTextContent('999-9-99999-9');
  });

  it('asks once more for the number that is typed now when it replaces that of another admin', async () => {
    open(SAVED);
    fake.server.saved = { ...fake.server.saved, paymentAccountNumber: '555-5-55555-5' };
    await type(/^เลขบัญชี/, '999-9-99999-1');
    await save();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ถูกต้อง บันทึก' }));
    expect(screen.getByRole('alert')).toHaveTextContent('เลขบัญชี: 555-5-55555-5');

    await type(/^เลขบัญชี/, '999-9-99999-9');
    const mine = () => userEvent.click(screen.getByRole('button', { name: 'บันทึกของฉันแทน' }));
    await mine();
    expect(fake.sent()).toEqual([]);
    expect(dialog()).toHaveTextContent('เดิม: 555-5-55555-5');
    expect(dialog()).toHaveTextContent('999-9-99999-9');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'กลับไปแก้' }));
    expect(fake.sent()).toEqual([]);

    await mine();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ถูกต้อง บันทึก' }));
    expect(fake.sent()).toEqual([{ paymentAccountNumber: '999-9-99999-9' }]);
    expect(preview()).toHaveTextContent('999-9-99999-9');
  });

  it('shows what customers see, which is not what is being typed', async () => {
    open(SAVED);
    expect(preview()).toHaveTextContent('123-4-56789-0');
    await type(/^เลขบัญชี/, '999-9-99999-9');
    expect(preview()).not.toHaveTextContent('999-9-99999-9');
  });

  it('says that customers are asked to contact the dorm while nothing is set', () => {
    open();
    expect(preview()).toHaveTextContent('ติดต่อหอพัก');
  });

  it('wants the bank and the name with an account number', async () => {
    open();
    await type(/^เลขบัญชี/, '123-4-56789-0');
    await save();
    expect(box(/^ธนาคาร/)).toHaveAccessibleDescription(/กรุณากรอก/);
    expect(box(/^ชื่อบัญชี/)).toHaveAccessibleDescription(/กรุณากรอก/);
    expect(fake.sent()).toEqual([]);
  });

  it('reminds of the QR picture, which stays the old one', async () => {
    open({ ...SAVED, paymentQrUrl: QR });
    await type(/^พร้อมเพย์/, '0899999999');
    await save();
    expect(dialog()).toHaveTextContent('รูป QR ยังเป็นรูปเดิม');
    expect(dialog()).toHaveTextContent('089-999-9999');
  });

  it('stays open and says why when it could not be saved', async () => {
    open(SAVED);
    await type(/^ธนาคาร/, 'อีกธนาคาร');
    await save();
    api.request.mockRejectedValue(new TypeError('x'));
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ถูกต้อง บันทึก' }));
    expect(await within(dialog()).findByRole('alert')).toBeInTheDocument();
  });
});
