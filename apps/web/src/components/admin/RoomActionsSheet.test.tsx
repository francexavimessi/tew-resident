import type { AdminRoomCard } from '@tew-resident/shared/schemas/rooms';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import {
  makeAdminRoom,
  makeCatalog,
  makePhoto,
  makeRoomRecord,
  makeRoomType,
  uuid,
} from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { RoomActionsSheet } from './RoomActionsSheet';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: vi.fn() }));

const onDone = vi.fn();
const onRemove = vi.fn();
const onStale = vi.fn();
const onNotice = vi.fn();
function open(room: Partial<AdminRoomCard> = {}, catalog = makeCatalog()) {
  render(
    <AdminDialog isOpen onClose={() => undefined}>
      <RoomActionsSheet
        room={makeAdminRoom(room)}
        floorLabel="ชั้น 3"
        floors={[{ id: uuid(3), number: 3, label: 'ชั้น 3' }]}
        catalog={catalog}
        onDone={onDone}
        onRemove={onRemove}
        onStale={onStale}
        onGone={vi.fn()}
        onNotice={onNotice}
      />
    </AdminDialog>,
  );
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name });

beforeEach(() => {
  for (const mock of [onDone, onRemove, onStale]) mock.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeRoomRecord());
});

describe('RoomActionsSheet', () => {
  it('names the room, its status in words, and what can be done', () => {
    open();
    const dialog = screen.getByRole('dialog', { name: 'ห้อง 301' });
    expect(dialog).toHaveTextContent('ว่าง');
    expect(button('แก้ไขข้อมูลห้อง')).toBeInTheDocument();
    expect(button('ปิดปรับปรุง')).toBeInTheDocument();
    expect(button('ลบห้องนี้')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ดูหน้าห้องบนเว็บ/ })).toHaveAttribute(
      'href',
      '/rooms/301',
    );
  });

  it.each([
    ['RESERVED', { activeBookingStatus: 'PENDING', activeBookingId: uuid(5) }, 'มีการจองที่รออนุมัติ'],
    ['OCCUPIED', { tenantName: 'สมชาย ใจดี', activeTenancyId: uuid(6) }, 'สมชาย ใจดี'],
  ] as const)(
    'has no maintenance switch for a %s room, and says who has it',
    (status, room, text) => {
      open({ status, ...room });
      expect(button(/ปรับปรุง/)).toBeNull();
      expect(screen.getByRole('dialog')).toHaveTextContent(text);
    },
  );

  it('closes a room for maintenance, and opens it again', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'ปิดปรับปรุง' }));
    expect(apiRequest).toHaveBeenCalledWith(
      'PUT',
      `/api/admin/rooms/${uuid(301)}/maintenance`,
      expect.objectContaining({ body: { on: true } }),
    );
    expect(onDone).toHaveBeenCalledWith('ปิดปรับปรุงห้อง 301 แล้ว');
  });

  it('ends the maintenance of a room', async () => {
    open({ status: 'MAINTENANCE' });
    await userEvent.click(screen.getByRole('button', { name: 'เปิดให้จองอีกครั้ง' }));
    expect(apiRequest).toHaveBeenCalledWith(
      'PUT',
      expect.any(String),
      expect.objectContaining({ body: { on: false } }),
    );
  });

  it('shows why the server refuses, and has the page read again', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'ห้องนี้มีการจองอยู่'));
    open();
    await userEvent.click(screen.getByRole('button', { name: 'ปิดปรับปรุง' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ห้องนี้มีการจองอยู่');
    expect(onStale).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('loads the room for editing, and says when it is gone', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'แก้ไขข้อมูลห้อง' }));
    expect(await screen.findByRole('textbox', { name: /^เลขห้อง/ })).toHaveValue('301');
    expect(screen.getByRole('dialog', { name: 'แก้ไขห้อง 301' })).toHaveFocus();
  });

  it('has the page read again when the room to edit is gone', async () => {
    apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    open();
    await userEvent.click(screen.getByRole('button', { name: 'แก้ไขข้อมูลห้อง' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/ถูกลบไปแล้ว/);
    expect(onStale).toHaveBeenCalled();
  });

  it('does not edit a room that has been archived meanwhile', async () => {
    apiRequest.mockResolvedValue(makeRoomRecord({ archivedAt: '2026-12-20T03:00:00.000Z' }));
    open();
    await userEvent.click(screen.getByRole('button', { name: 'แก้ไขข้อมูลห้อง' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/ที่เก็บ/);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('leaves the removal to the removal dialog', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'ลบห้องนี้' }));
    expect(onRemove).toHaveBeenCalled();
    await waitFor(() => expect(apiRequest).not.toHaveBeenCalled());
  });

  describe('the photos', () => {
    const withTypePhotos = (count: number) =>
      makeCatalog({
        roomTypes: [
          makeRoomType({ photos: Array.from({ length: count }, (_, n) => makePhoto(n + 1)) }),
        ],
      });
    const openPhotos = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'รูปของห้อง' }));
      return screen.findByRole('dialog', { name: 'รูปของห้อง 301' });
    };

    it('of a room without any: a badge says that those of the type are used', async () => {
      open({}, withTypePhotos(2));
      const dialog = await openPhotos();
      expect(dialog).toHaveTextContent('ใช้รูปของประเภทห้อง');
      expect(dialog).toHaveTextContent(/เว็บแสดงรูปของประเภท แอร์ 2 รูป/);
      expect(dialog).toHaveFocus();
    });

    it('does not say so when the type has none either', async () => {
      open({}, withTypePhotos(0));
      const dialog = await openPhotos();
      expect(dialog).not.toHaveTextContent('ใช้รูปของประเภทห้อง');
      expect(dialog).toHaveTextContent(/ภาพสำรอง/);
    });

    it('of a room with its own: those come first, and those of the type after them', async () => {
      apiRequest.mockResolvedValue(makeRoomRecord({ photos: [makePhoto(1)] }));
      open({}, withTypePhotos(2));
      const dialog = await openPhotos();
      expect(dialog).not.toHaveTextContent('ใช้รูปของประเภทห้อง');
      expect(dialog).toHaveTextContent(/รูปของห้องนี้ก่อน แล้วต่อด้วยรูปของประเภท แอร์ 2 รูป/);
      expect(dialog).toHaveTextContent(/รูปปก.*ของห้องนี้/);
    });

    it('cannot be opened for a room that is gone', async () => {
      apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
      open();
      await userEvent.click(screen.getByRole('button', { name: 'รูปของห้อง' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/ถูกลบไปแล้ว/);
      expect(onStale).toHaveBeenCalled();
    });
  });
});
