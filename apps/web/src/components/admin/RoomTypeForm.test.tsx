import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeRoomType, TYPE_AIR, uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { RoomTypeForm } from './RoomTypeForm';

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

const AMENITIES = [
  { id: uuid(9201), code: 'fridge', label: 'ตู้เย็น', icon: 'Refrigerator' },
  { id: uuid(9202), code: 'wifi', label: 'Wi-Fi', icon: 'Wifi' },
];
const onSaved = vi.fn();
function open(roomType?: RoomType, amenities = AMENITIES) {
  render(
    <AdminDialog isOpen onClose={() => undefined}>
      <RoomTypeForm roomType={roomType} amenities={amenities} onSaved={onSaved} />
    </AdminDialog>,
  );
}
const box = (name: RegExp) => screen.getByRole('textbox', { name });
const save = () => userEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

beforeEach(() => {
  onSaved.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeRoomType());
});

describe('a new type', () => {
  it('is sent with its amenities and tour', async () => {
    open();
    await userEvent.type(box(/^ชื่อประเภท/), 'แอร์');
    await userEvent.type(box(/^ชื่อภาษาอังกฤษ/), 'air');
    await userEvent.type(box(/^ลิงก์วิดีโอ/), 'https://example.com/tour');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Wi-Fi' }));
    await save();
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/admin/room-types',
      expect.objectContaining({
        body: {
          name: 'แอร์',
          code: 'air',
          description: null,
          tourUrl: 'https://example.com/tour',
          amenityIds: [uuid(9202)],
        },
      }),
    );
    expect(onSaved).toHaveBeenCalledWith('เพิ่มประเภท แอร์ แล้ว');
  });

  it('explains the English name, and refuses Thai or capitals there', async () => {
    open();
    expect(box(/^ชื่อภาษาอังกฤษ/)).toHaveAccessibleDescription(/ลิงก์/);
    await userEvent.type(box(/^ชื่อประเภท/), 'แอร์');
    await userEvent.type(box(/^ชื่อภาษาอังกฤษ/), 'แอร์');
    await save();
    expect(box(/^ชื่อภาษาอังกฤษ/)).toHaveAccessibleDescription(/a-z/);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('refuses a tour that is not https', async () => {
    open();
    await userEvent.type(box(/^ลิงก์วิดีโอ/), 'http://example.com');
    await save();
    expect(box(/^ลิงก์วิดีโอ/)).toHaveAccessibleDescription(/https:/);
  });

  it('shows an English name that is taken at its field', async () => {
    const message = 'รหัสนี้ถูกใช้แล้ว กรุณาใช้รหัสอื่น';
    apiRequest.mockRejectedValue(new ApiError(409, 'DUPLICATE_CODE', message, { code: message }));
    open();
    await userEvent.type(box(/^ชื่อประเภท/), 'แอร์');
    await userEvent.type(box(/^ชื่อภาษาอังกฤษ/), 'air');
    await save();
    await waitFor(() => expect(box(/^ชื่อภาษาอังกฤษ/)).toHaveFocus());
    expect(box(/^ชื่อภาษาอังกฤษ/)).toHaveAccessibleDescription(/ถูกใช้แล้ว/);
  });

  it('can be made in a dorm without any amenity, and says why there is no choice', async () => {
    open(undefined, []);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/ยังไม่มีรายการสิ่งอำนวยความสะดวก/)).toBeInTheDocument();
    await userEvent.type(box(/^ชื่อประเภท/), 'พัดลม');
    await userEvent.type(box(/^ชื่อภาษาอังกฤษ/), 'fan');
    await save();
    expect(onSaved).toHaveBeenCalled();
  });

  it('without an answer finds the type and does not create it twice', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce([makeRoomType()]);
    open();
    await userEvent.type(box(/^ชื่อประเภท/), 'แอร์');
    await userEvent.type(box(/^ชื่อภาษาอังกฤษ/), 'air');
    await save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(apiRequest.mock.calls.map(([method]) => method)).toEqual(['POST', 'GET']);
  });
});

describe('an existing type', () => {
  it('sends only what was changed', async () => {
    open(makeRoomType({ amenityIds: [uuid(9201)], description: 'เดิม' }));
    expect(screen.getByRole('checkbox', { name: 'ตู้เย็น' })).toBeChecked();
    await userEvent.clear(box(/^รายละเอียด/));
    await save();
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      `/api/admin/room-types/${TYPE_AIR}`,
      expect.objectContaining({ body: { description: null } }),
    );
    expect(onSaved).toHaveBeenCalledWith('บันทึกประเภท แอร์ แล้ว');
  });

  it('sends nothing when nothing was changed', async () => {
    open(makeRoomType());
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้แก้ไข');
    expect(apiRequest).not.toHaveBeenCalled();
  });
});

it('says that the type was deleted meanwhile, and what to do', async () => {
  apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
  open(makeRoomType());
  await userEvent.type(box(/^ชื่อประเภท/), 'ใหม่');
  await save();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ประเภทนี้ถูกลบไปแล้ว จึงไม่ได้บันทึก ปิดหน้าต่างนี้แล้วเพิ่มใหม่ถ้ายังต้องการ',
  );
});
