import type { MoveInFeeItem } from '@tew-resident/shared/schemas/catalog';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeRoomType, TYPE_AIR, uuid } from '@/test/admin-fixtures';
import { makeSettings } from '@/test/settings-fixtures';

import { MoveInFeesEditor } from './MoveInFeesEditor';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const FEE: MoveInFeeItem = {
  id: uuid(501),
  label: 'ค่าทำสัญญา',
  amountSatang: 50_000,
  roomTypeId: null,
};
let onServer: MoveInFeeItem[];
const calls = (method: string) =>
  api.request.mock.calls
    .filter(([of]) => of === method)
    .map(([, path, options]) => ({ path, body: (options as { body?: object }).body }));

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const dialog = () => screen.getByRole('dialog');
const box = (name: RegExp) => within(dialog()).getByRole('textbox', { name });
async function retype(name: RegExp, text: string) {
  await userEvent.clear(box(name));
  await userEvent.type(box(name), text);
}
const save = () => userEvent.click(within(dialog()).getByRole('button', { name: 'บันทึก' }));

beforeEach(() => {
  onServer = [FEE];
  api.request
    .mockReset()
    .mockImplementation((method: string, path: string, { body }: { body?: object }) => {
      const id = path.split('/').at(-1);
      if (method === 'POST') {
        const item = { id: uuid(502), ...body } as MoveInFeeItem;
        onServer = [...onServer, item];
        return Promise.resolve(item);
      }
      if (method === 'PATCH') {
        onServer = onServer.map((item) => (item.id === id ? { ...item, ...body } : item));
        return Promise.resolve(onServer.find((item) => item.id === id));
      }
      if (method === 'DELETE') {
        onServer = onServer.filter((item) => item.id !== id);
        return Promise.resolve({ result: 'DELETED' });
      }
      return Promise.resolve(onServer);
    });
});
const open = () =>
  render(
    <SettingsProvider settings={makeSettings()}>
      <MoveInFeesEditor
        fees={onServer}
        roomTypes={[makeRoomType(), makeRoomType({ id: uuid(9002), name: 'พัดลม', archived: true })]}
      />
    </SettingsProvider>,
  );

describe('MoveInFeesEditor (AC-42)', () => {
  it('takes baht, sends satang, and shows the new fee', async () => {
    open();
    await press('เพิ่มค่าแรกเข้า');
    await userEvent.type(box(/^ชื่อรายการ/), 'ค่าคีย์การ์ด');
    await userEvent.type(box(/^จำนวนเงิน/), '1,250');
    await save();
    expect(calls('POST')).toEqual([
      {
        path: '/api/admin/move-in-fees',
        body: { label: 'ค่าคีย์การ์ด', amountSatang: 125_000, roomTypeId: null },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('list', { name: /^ค่าแรกเข้า/ })).toHaveTextContent('1,250 บาท');
    expect(screen.getByText('เพิ่มค่าแรกเข้า ค่าคีย์การ์ด แล้ว')).toBeInTheDocument();
  });

  it.each(['12.50', '-1', '100001', 'ฟรี', ''])('refuses %s baht', async (typed) => {
    open();
    await press('แก้ไข ค่าทำสัญญา');
    await userEvent.clear(box(/^จำนวนเงิน/));
    if (typed) await userEvent.type(box(/^จำนวนเงิน/), typed);
    await save();
    expect(box(/^จำนวนเงิน/)).toHaveAccessibleDescription(/ต้องเป็นจำนวนบาทเต็ม 0–100,000 บาท/);
    expect(calls('PATCH')).toEqual([]);
  });

  it('sends only what was changed, such as the type it is for', async () => {
    open();
    await press('แก้ไข ค่าทำสัญญา');
    const type = within(dialog()).getByRole('combobox', { name: 'ใช้กับ' });
    expect(
      within(type)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['ทุกประเภทห้อง', 'เฉพาะ แอร์']);
    await userEvent.selectOptions(type, 'เฉพาะ แอร์');
    await save();
    expect(calls('PATCH')).toEqual([
      { path: `/api/admin/move-in-fees/${FEE.id}`, body: { roomTypeId: TYPE_AIR } },
    ]);
    expect(screen.getByRole('list', { name: /^ค่าแรกเข้า/ })).toHaveTextContent('เฉพาะ แอร์');
  });

  it('without an answer looks whether the fee is there, and never adds it twice', async () => {
    open();
    const normal = api.request.getMockImplementation()!;
    api.request.mockImplementation((method: string, ...rest: unknown[]) => {
      const answer: unknown = normal(method, ...rest);
      return method === 'POST' ? Promise.reject(new ApiError(0, 'NETWORK', 'x')) : answer;
    });
    await press('เพิ่มค่าแรกเข้า');
    await userEvent.type(box(/^ชื่อรายการ/), 'ค่าคีย์การ์ด');
    await userEvent.type(box(/^จำนวนเงิน/), '100');
    await save();
    expect(calls('POST')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('list', { name: /^ค่าแรกเข้า/ })).toHaveTextContent('ค่าคีย์การ์ด');
  });

  it('does not take a fee that was there before for the one that got lost', async () => {
    open();
    const normal = api.request.getMockImplementation()!;
    api.request.mockImplementation((method: string, ...rest: unknown[]): unknown =>
      method === 'POST' ? Promise.reject(new ApiError(0, 'NETWORK', 'x')) : normal(method, ...rest),
    );
    const { label, amountSatang } = FEE;
    await press('เพิ่มค่าแรกเข้า');
    await userEvent.type(box(/^ชื่อรายการ/), label);
    await userEvent.type(box(/^จำนวนเงิน/), String(amountSatang / 100));
    await save();
    expect(screen.getByRole('dialog')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(box(/^ชื่อรายการ/)).toHaveValue(label);
  });

  it('asks before it removes a fee', async () => {
    open();
    await press('แก้ไข ค่าทำสัญญา');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ลบค่าแรกเข้านี้' }));
    expect(calls('DELETE')).toEqual([]);
    expect(dialog()).toHaveTextContent('ยอดวันย้ายเข้า');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'ลบถาวร' }));
    expect(calls('DELETE')).toHaveLength(1);
    expect(screen.getByText('ยังไม่มีค่าแรกเข้า')).toBeInTheDocument();
  });

  it('says so when another admin has removed it meanwhile', async () => {
    open();
    await press('แก้ไข ค่าทำสัญญา');
    onServer = [];
    api.request.mockImplementation((method: string) =>
      method === 'PATCH'
        ? Promise.reject(new ApiError(404, 'NOT_FOUND', 'ไม่พบ'))
        : Promise.resolve(onServer),
    );
    await retype(/^ชื่อรายการ/, 'อีกชื่อ');
    await save();
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('ถูกลบไปแล้ว');
  });

  it('does not overwrite what another admin has changed meanwhile', async () => {
    open();
    await press('แก้ไข ค่าทำสัญญา');
    onServer = [{ ...FEE, amountSatang: 70_000 }];
    await retype(/^จำนวนเงิน/, '900');
    await save();
    expect(calls('PATCH')).toEqual([]);
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('เพิ่งแก้รายการนี้');
  });
});
