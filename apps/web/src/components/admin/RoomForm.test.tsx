import type { AdminRoom } from '@tew-resident/shared/schemas/rooms';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import {
  makeAdminFloor,
  makeAdminRoom,
  makeCatalog,
  makePlan,
  makeRoomRecord,
  TYPE_AIR,
  TYPE_OLD,
  uuid,
} from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { RoomForm } from './RoomForm';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const floors = [
  { id: uuid(4), number: 4, label: 'ชั้น 4' },
  { id: uuid(3), number: 3, label: 'ชั้น 3' },
];
const onSaved = vi.fn();
const onGone = vi.fn();
function open(room?: AdminRoom) {
  render(
    <AdminDialog isOpen onClose={() => undefined}>
      <RoomForm
        floors={floors}
        floorId={uuid(3)}
        catalog={makeCatalog()}
        room={room}
        onSaved={onSaved}
        onGone={onGone}
      />
    </AdminDialog>,
  );
}
const box = (name: string | RegExp) => screen.getByRole('textbox', { name });
const number = () => box(/^เลขห้อง/);
const rent = () => box(/^ค่าเช่าต่อเดือน/);
const save = () => screen.getByRole('button', { name: 'บันทึก' });
const type = () => screen.getByRole('combobox', { name: 'ประเภทห้อง' });

async function fillNew(roomNumber = '305') {
  const user = userEvent.setup();
  await user.type(number(), roomNumber);
  await user.selectOptions(type(), 'แอร์');
  await user.type(box(/^ขนาดห้อง/), '24.5');
  await user.type(rent(), '4,500');
  await user.type(box(/^เงินประกัน/), '0');
  return user;
}

beforeEach(() => {
  onSaved.mockReset();
  onGone.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeRoomRecord());
});

describe('a new room', () => {
  it('is typed in baht and sent in satang, on the floor it was opened for', async () => {
    open();
    const user = await fillNew();
    await user.click(screen.getByRole('checkbox', { name: 'ห้องมุม' }));
    await user.click(screen.getByRole('checkbox', { name: 'ตู้เย็น' }));
    await user.click(save());
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/admin/rooms',
      expect.objectContaining({
        body: {
          floorId: uuid(3),
          number: '305',
          roomTypeId: TYPE_AIR,
          sizeSqm: 24.5,
          rentSatang: 450_000,
          depositSatang: 0,
          tagIds: [uuid(9101)],
          amenityIds: [uuid(9201)],
          tourUrl: null,
          note: null,
        },
      }),
    );
    expect(onSaved).toHaveBeenCalledWith('เพิ่มห้อง 305 แล้ว');
  });

  it('offers no archived type or tag', () => {
    open();
    expect(screen.queryByRole('option', { name: /โบราณ/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /วิวสวน/ })).toBeNull();
  });

  it('shows a taken number at its field and keeps the rest (AC-18)', async () => {
    const taken = 'เลขห้องนี้มีอยู่แล้ว';
    apiRequest.mockRejectedValue(
      new ApiError(409, 'DUPLICATE_ROOM_NUMBER', taken, { number: taken }),
    );
    open();
    const user = await fillNew('301');
    await user.click(save());
    await waitFor(() => expect(number()).toHaveFocus());
    expect(number()).toHaveAccessibleDescription(new RegExp(taken));
    expect(rent()).toHaveValue('4,500');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it.each([
    ['4500.50', /บาทเต็ม/],
    ['0', /1–1,000,000 บาท/],
    ['1000001', /1–1,000,000 บาท/],
    ['สี่พัน', /บาทเต็ม/],
  ])('refuses a rent of %s in words about baht', async (typed, message) => {
    open();
    const user = await fillNew();
    await user.clear(rent());
    await user.type(rent(), typed);
    await user.click(save());
    expect(rent()).toHaveAccessibleDescription(message);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('refuses a tour that is not https', async () => {
    open();
    const user = await fillNew();
    await user.type(box(/^ลิงก์วิดีโอ/), 'http://example.com/tour');
    await user.click(save());
    expect(box(/^ลิงก์วิดีโอ/)).toHaveAccessibleDescription(/https:/);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('without an answer finds the room and does not create it twice', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce(
      makePlan([makeAdminFloor(3, [makeAdminRoom({ number: '305' })])]),
    );
    open();
    const user = await fillNew();
    await user.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('เพิ่มห้อง 305 แล้ว'));
    expect(apiRequest.mock.calls.map(([method]) => method)).toEqual(['POST', 'GET']);
  });
});

describe('an existing room', () => {
  it('sends only what was changed', async () => {
    const user = userEvent.setup();
    open(makeRoomRecord({ note: 'หมายเหตุเดิม' }));
    expect(rent()).toHaveValue('4500');
    await user.clear(rent());
    await user.type(rent(), '4800');
    await user.click(save());
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      `/api/admin/rooms/${uuid(301)}`,
      expect.objectContaining({ body: { rentSatang: 480_000 } }),
    );
    expect(onSaved).toHaveBeenCalledWith('บันทึกห้อง 301 แล้ว');
  });

  it('says that a new price is for new bookings only', () => {
    open(makeRoomRecord());
    expect(screen.getByText(/ราคาใหม่ใช้กับการจองใหม่เท่านั้น/)).toBeInTheDocument();
  });

  it('keeps the archived type and tag it has, and can empty text', async () => {
    const user = userEvent.setup();
    open(
      makeRoomRecord({
        roomType: { id: TYPE_OLD, name: 'โบราณ', archived: true },
        tagIds: [uuid(9102)],
        note: 'x',
      }),
    );
    expect(type()).toHaveDisplayValue('โบราณ (เลิกใช้แล้ว)');
    expect(screen.getByRole('checkbox', { name: 'วิวสวน (เลิกใช้แล้ว)' })).toBeChecked();
    await user.clear(box(/^บันทึกสำหรับแอดมิน/));
    await user.click(save());
    expect(apiRequest.mock.calls[0]?.[2].body).toEqual({ note: null });
  });

  it('sends nothing when nothing was changed', async () => {
    open(makeRoomRecord());
    await userEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้แก้ไข');
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('without an answer reads the room again', async () => {
    const user = userEvent.setup();
    open(makeRoomRecord());
    await user.clear(rent());
    await user.type(rent(), '4800');
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce(makeRoomRecord({ rentSatang: 480_000 }));
    await user.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(apiRequest.mock.calls.map(([method]) => method)).toEqual(['PATCH', 'GET']);
  });
});

it('says that the room was deleted meanwhile, and what to do', async () => {
  apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
  open(makeRoomRecord());
  await userEvent.type(rent(), '0');
  await userEvent.click(save());
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('ห้องนี้ถูกลบไปแล้ว จึงไม่ได้บันทึก');
  expect(alert).toHaveTextContent('เพิ่มใหม่ถ้ายังต้องการ');
  expect(onGone).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
});
