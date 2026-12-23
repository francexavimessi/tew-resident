import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePhoto, makePicture, makeRoomType, TYPE_AIR, uuid } from '@/test/admin-fixtures';
import { layOutLists } from '@/test/sortable-layout';

import { RoomTypeList } from './RoomTypeList';

const { apiRequest, uploadRequest, refresh } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
  uploadRequest:
    vi.fn<(method: string, path: string, options: { body: FormData }) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const FAN = uuid(9003);
const fan = (overrides: Partial<RoomType> = {}) =>
  makeRoomType({ id: FAN, code: 'fan', name: 'พัดลม', roomCount: 0, ...overrides });
const open = (roomTypes: RoomType[] = [makeRoomType({ roomCount: 12 }), fan()]) =>
  render(<RoomTypeList roomTypes={roomTypes} amenities={[]} />);
const manage = (name: string) =>
  userEvent.click(screen.getByRole('button', { name: `จัดการ ${name}` }));
const press = (name: string | RegExp) =>
  userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
const names = () => screen.getAllByRole('heading', { level: 2 }).map((node) => node.textContent);

beforeEach(() => {
  layOutLists();
  refresh.mockReset();
  uploadRequest.mockReset();
  apiRequest.mockReset().mockImplementation((method) => {
    if (method === 'GET') return Promise.resolve([makeRoomType({ roomCount: 12 }), fan()]);
    if (method === 'DELETE') return Promise.resolve({ result: 'DELETED' });
    return Promise.resolve(makeRoomType());
  });
});
afterEach(() => vi.restoreAllMocks());

describe('the list', () => {
  it('starts an empty dorm: says what a type is and lets the first be added', async () => {
    open([]);
    expect(screen.getByText('ยังไม่มีประเภทห้อง')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'เพิ่มประเภทห้อง' }));
    expect(screen.getByRole('dialog', { name: 'เพิ่มประเภทห้อง' })).toBeInTheDocument();
  });

  it('shows what each type has, and marks one that is no longer used in words', () => {
    open([makeRoomType({ roomCount: 12, photos: [makePhoto(1)] }), fan({ archived: true })]);
    const [air, old] = screen.getAllByRole('listitem');
    expect(air).toHaveTextContent('12 ห้อง');
    expect(air).toHaveTextContent('1 รูป');
    expect(old).toHaveTextContent('เลิกใช้แล้ว');
  });

  it('leads on to the rooms while no room has a type yet', () => {
    open([fan()]);
    expect(screen.getByRole('link', { name: /เพิ่มชั้นและห้อง/ })).toHaveAttribute(
      'href',
      '/admin/rooms',
    );
  });

  it('is put in order, archived types included, as the site lists them', async () => {
    open();
    apiRequest.mockResolvedValue([fan(), makeRoomType({ roomCount: 12 })]);
    await userEvent.click(screen.getByRole('button', { name: /^เลื่อนขึ้น.*พัดลม/ }));
    expect(names()).toEqual(['พัดลม', 'แอร์']);
    expect(apiRequest).toHaveBeenCalledWith(
      'PUT',
      '/api/admin/room-types/order',
      expect.objectContaining({ body: { ids: [FAN, TYPE_AIR] } }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});

describe('a type that rooms use', () => {
  it('is retired, and it is said what that means for its rooms', async () => {
    apiRequest.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET' ? [makeRoomType({ roomCount: 12 })] : { result: 'ARCHIVED' },
      ),
    );
    open();
    await manage('แอร์');
    await press('เลิกใช้ประเภทนี้');
    const dialog = screen.getByRole('dialog', { name: 'เลิกใช้ประเภท แอร์' });
    expect(dialog).toHaveTextContent(/12 ห้อง/);
    expect(dialog).toHaveTextContent(/ห้องเดิม.*ไม่เปลี่ยน/);
    expect(dialog).toHaveTextContent(/กลับมาใช้/);
    await press('เลิกใช้');
    expect(apiRequest).toHaveBeenCalledWith(
      'DELETE',
      `/api/admin/room-types/${TYPE_AIR}`,
      expect.anything(),
    );
    await waitFor(() => expect(screen.getByText('เลิกใช้ประเภท แอร์ แล้ว')).toBeInTheDocument());
  });

  it('comes back', async () => {
    open([makeRoomType({ archived: true })]);
    await manage('แอร์');
    expect(screen.queryByRole('button', { name: /^เลิกใช้/ })).toBeNull();
    await press('นำกลับมาใช้');
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      `/api/admin/room-types/${TYPE_AIR}`,
      expect.objectContaining({ body: { archived: false } }),
    );
  });
});

describe('a type without rooms', () => {
  it('is deleted for good, with its photos, and that is said first', async () => {
    open();
    await manage('พัดลม');
    await press('ลบประเภทนี้');
    expect(screen.getByRole('dialog', { name: 'ลบประเภท พัดลม' })).toHaveTextContent(/กู้คืนไม่ได้/);
    await press('ลบถาวร');
    await waitFor(() => expect(screen.getByText('ลบประเภท พัดลม แล้ว')).toBeInTheDocument());
  });

  it('that lost its rooms meanwhile is not deleted without a new question', async () => {
    // Shown with 12 rooms: "retire". By now it has none: DELETE would be for good.
    apiRequest.mockImplementation((method) =>
      Promise.resolve(method === 'GET' ? [makeRoomType({ roomCount: 0 })] : { result: 'DELETED' }),
    );
    open();
    await manage('แอร์');
    await press('เลิกใช้ประเภทนี้');
    await press('เลิกใช้');
    expect(await screen.findByRole('dialog', { name: 'ลบประเภท แอร์' })).toHaveTextContent(
      /กู้คืนไม่ได้/,
    );
    expect(apiRequest).not.toHaveBeenCalledWith('DELETE', expect.anything(), expect.anything());
  });
});

describe('the photos and the floor plan of a type', () => {
  it('has the photo manager for every room of the type', async () => {
    open([makeRoomType({ roomCount: 12, photos: [makePhoto(1)] })]);
    await manage('แอร์');
    await press(/^รูปของประเภทนี้/);
    const dialog = screen.getByRole('dialog', { name: 'รูปของประเภท แอร์' });
    expect(dialog).toHaveTextContent(/ทุกห้องประเภทนี้/);
    expect(within(dialog).getAllByRole('img')).toHaveLength(1);
  });

  it('uploads a floor plan', async () => {
    const floorPlan = { src: `/media/${uuid(1)}`, alt: 'แปลนห้องแอร์' };
    uploadRequest.mockResolvedValue(makeRoomType({ floorPlan }));
    open();
    await manage('แอร์');
    await press(/^แปลนห้อง/);
    await userEvent.upload(screen.getByLabelText(/^เลือกรูปแปลน/), makePicture('plan.png'));
    await waitFor(() => expect(uploadRequest).toHaveBeenCalled());
    expect(uploadRequest.mock.calls[0]?.slice(0, 2)).toEqual([
      'PUT',
      `/api/admin/room-types/${TYPE_AIR}/floor-plan`,
    ]);
    expect(await screen.findByRole('img', { name: 'แปลนห้องแอร์' })).toBeInTheDocument();
    // In the dialog: the page behind it is hidden from screen readers.
    expect(screen.getByRole('dialog')).toHaveTextContent(/บันทึกแปลนห้องของประเภท แอร์ แล้ว/);
    expect(refresh).toHaveBeenCalled();
  });

  it('refuses a file that is no picture before it is sent', async () => {
    open();
    await manage('แอร์');
    await press(/^แปลนห้อง/);
    await userEvent.upload(
      screen.getByLabelText(/^เลือกรูปแปลน/),
      makePicture('plan.jpg', [0x25, 0x50, 0x44, 0x46]),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/JPG, PNG หรือ WebP/);
    expect(uploadRequest).not.toHaveBeenCalled();
  });

  it('without an answer looks whether the plan has changed', async () => {
    const floorPlan = { src: `/media/${uuid(2)}`, alt: 'แปลนห้องแอร์' };
    uploadRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValue([makeRoomType({ floorPlan })]);
    open([makeRoomType({ floorPlan: { src: `/media/${uuid(1)}`, alt: 'แปลนห้องแอร์' } })]);
    await manage('แอร์');
    await press(/^แปลนห้อง/);
    await userEvent.upload(screen.getByLabelText(/^เปลี่ยนรูปแปลน/), makePicture());
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'แปลนห้องแอร์' }).getAttribute('src')).toContain(
        uuid(2),
      ),
    );
    expect(uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('removes the plan only after a question', async () => {
    apiRequest.mockResolvedValue(makeRoomType());
    open([makeRoomType({ floorPlan: { src: `/media/${uuid(1)}`, alt: 'แปลนห้องแอร์' } })]);
    await manage('แอร์');
    await press(/^แปลนห้อง/);
    await press('ลบแปลน');
    expect(screen.getByRole('dialog', { name: 'ลบแปลนห้อง' })).toHaveTextContent(/กู้คืนไม่ได้/);
    expect(apiRequest).not.toHaveBeenCalled();
    await press('ลบถาวร');
    expect(apiRequest).toHaveBeenCalledWith(
      'DELETE',
      `/api/admin/room-types/${TYPE_AIR}/floor-plan`,
      expect.anything(),
    );
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
  });

  it('an upload that is closed on goes on, and the page tells how it ended', async () => {
    let refuse: () => void = () => undefined;
    uploadRequest.mockImplementation(
      () =>
        new Promise((_, reject) => {
          refuse = () => reject(new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'เปิดไฟล์รูปไม่ได้'));
        }),
    );
    open();
    await manage('แอร์');
    await press(/^แปลนห้อง/);
    await userEvent.upload(screen.getByLabelText(/^เลือกรูปแปลน/), makePicture());
    await waitFor(() => expect(uploadRequest).toHaveBeenCalled());
    await userEvent.keyboard('{Escape}');
    await press('ปิดเลย');
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => refuse());
    await waitFor(() =>
      expect(screen.getByText(/แปลนห้อง.*ไม่สำเร็จ.*เปิดไฟล์รูปไม่ได้/)).toBeInTheDocument(),
    );
  });
});
