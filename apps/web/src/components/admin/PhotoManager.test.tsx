import type { PhotoCategory } from '@tew-resident/shared/photo-alt';
import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePhoto, makePicture, makeRoomRecord, uuid } from '@/test/admin-fixtures';
import { layOutLists } from '@/test/sortable-layout';

import { AdminDialog } from './AdminDialog';
import { PhotoManager } from './PhotoManager';

const { apiRequest, uploadRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
  uploadRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body: FormData; onProgress: (sent: number) => void },
      ) => Promise<unknown>
    >(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest }));

const three = () => [
  makePhoto(1),
  makePhoto(2, { category: 'BATHROOM', caption: 'เครื่องทำน้ำอุ่น' }),
  makePhoto(3, { category: 'VIEW' }),
];
const onChanged = vi.fn();
const onNotice = vi.fn();
const onClose = vi.fn();
const defaultAlt = (category: PhotoCategory) => `ค่าเริ่มต้น ${category}`;
function open(photos: AdminPhoto[] = three()) {
  return render(
    <AdminDialog isOpen onClose={onClose}>
      <PhotoManager
        title="รูปของห้อง 301"
        owner={{ kind: 'room', id: uuid(301) }}
        photos={photos}
        defaultAlt={defaultAlt}
        note={(count) => <p>มี {count} รูป</p>}
        onChanged={onChanged}
        onNotice={onNotice}
      />
    </AdminDialog>,
  );
}
const list = () => screen.getByRole('list', { name: 'รูปทั้งหมด เรียงตามที่แสดงบนเว็บ' });
const rows = () => within(list()).getAllByRole('listitem');
const row = (index: number) => {
  const item = rows()[index];
  if (!item) throw new Error(`no row ${index}`);
  return within(item);
};
const order = () =>
  rows().map((item) => within(item).getByRole('img').getAttribute('src')?.split('/')[2]);
const orderOf = (...photos: number[]) => photos.map((n) => uuid(8000 + n));
const input = () => screen.getByLabelText<HTMLInputElement>(/^เพิ่มรูป/);
/** What the last PUT …/order asked for. */
const askedOrder = () =>
  apiRequest.mock.calls.filter(([method]) => method === 'PUT').map(([, , { body }]) => body);

beforeEach(() => {
  layOutLists();
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  for (const mock of [onChanged, onNotice, onClose, uploadRequest]) mock.mockReset();
  apiRequest.mockReset().mockImplementation((method, _path, { body }) => {
    if (method === 'PUT') {
      const ids = body?.photoIds as string[];
      return Promise.resolve(ids.map((id) => three().find((photo) => photo.id === id)));
    }
    return Promise.resolve(three());
  });
});
afterEach(() => vi.restoreAllMocks());

describe('the list', () => {
  it('shows each photo with its category, caption and cover in words', () => {
    open();
    expect(rows()).toHaveLength(3);
    expect(row(0).getByText('รูปปก')).toBeInTheDocument();
    expect(row(1).queryByText('รูปปก')).toBeNull();
    expect(row(1).getByText('ห้องน้ำ')).toBeInTheDocument();
    expect(row(1).getByText('เครื่องทำน้ำอุ่น')).toBeInTheDocument();
    expect(row(0).getByRole('img')).toHaveAccessibleName('ห้อง 301 แอร์ 24 ตร.ม.');
    expect(screen.getByText('มี 3 รูป')).toBeInTheDocument();
  });

  it('has tips for taking pictures, and says that the place is removed from them', () => {
    open([]);
    expect(screen.getByText('เคล็ดลับถ่ายรูปห้อง')).toBeInTheDocument();
    expect(screen.getByText(/ตำแหน่งที่ถ่าย/)).toBeInTheDocument();
  });
});

describe('the order', () => {
  it('changes by keyboard, is read out in Thai, and is saved', async () => {
    open();
    const user = userEvent.setup();
    const handle = row(0).getByRole('button', { name: /^ลากเพื่อย้าย/ });
    expect(handle).toHaveAccessibleDescription(/กด Space/);
    handle.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(screen.getByText(/^ยกรูปที่ 1/)).toBeInTheDocument());
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByText(/อยู่ลำดับที่ 2 จาก 3/)).toBeInTheDocument());
    await user.keyboard(' ');
    await waitFor(() => expect(order()).toEqual(orderOf(2, 1, 3)));
    expect(apiRequest).toHaveBeenCalledWith(
      'PUT',
      `/api/admin/rooms/${uuid(301)}/photos/order`,
      expect.objectContaining({ body: { photoIds: [uuid(7002), uuid(7001), uuid(7003)] } }),
    );
    expect(screen.getByText(/^วางรูปที่ 1.*ลำดับที่ 2 จาก 3/)).toBeInTheDocument();
  });

  it('keeps it when a move is given up with Escape, and the dialog stays', async () => {
    open();
    const user = userEvent.setup();
    row(0)
      .getByRole('button', { name: /^ลากเพื่อย้าย/ })
      .focus();
    await user.keyboard(' ');
    await waitFor(() => expect(screen.getByText(/^ยกรูปที่ 1/)).toBeInTheDocument());
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByText(/^ยกเลิกการย้าย/)).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    expect(order()).toEqual(orderOf(1, 2, 3));
    expect(askedOrder()).toEqual([]);
  });

  it('changes with a button too, and says where the photo is now', async () => {
    open();
    await userEvent.click(row(2).getByRole('button', { name: /^เลื่อนขึ้น/ }));
    expect(order()).toEqual(orderOf(1, 3, 2));
    expect(screen.getByText(/ย้ายไปลำดับที่ 2 จาก 3/)).toBeInTheDocument();
    expect(row(0).getByRole('button', { name: /^เลื่อนขึ้น/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('saves quick moves one after the other, and ends with the last', async () => {
    const answers: (() => void)[] = [];
    apiRequest.mockImplementation(
      (_method, _path, { body }) =>
        new Promise((resolve) =>
          answers.push(() =>
            resolve((body?.photoIds as string[]).map((id) => three().find((p) => p.id === id))),
          ),
        ),
    );
    open();
    const user = userEvent.setup();
    await user.click(row(2).getByRole('button', { name: /^เลื่อนขึ้น/ }));
    await user.click(row(1).getByRole('button', { name: /^เลื่อนขึ้น/ }));
    expect(askedOrder()).toHaveLength(1);
    act(() => answers[0]?.());
    await waitFor(() => expect(askedOrder()).toHaveLength(2));
    expect(order()).toEqual(orderOf(3, 1, 2));
    act(() => answers[1]?.());
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(order()).toEqual(orderOf(3, 1, 2));
  });

  it('goes back to the order of the server when it cannot be saved', async () => {
    apiRequest.mockRejectedValue(new ApiError(400, 'VALIDATION', 'บันทึกไม่ได้'));
    open();
    await userEvent.click(row(2).getByRole('button', { name: /^เลื่อนขึ้น/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกไม่ได้');
    expect(order()).toEqual(orderOf(1, 2, 3));
  });

  it('shows the fresh list when somebody else has changed it', async () => {
    apiRequest.mockImplementation((method) =>
      method === 'PUT'
        ? Promise.reject(new ApiError(409, 'LIST_CHANGED', 'x'))
        : Promise.resolve(makeRoomRecord({ photos: [...three(), makePhoto(4)] })),
    );
    open();
    await userEvent.click(row(2).getByRole('button', { name: /^เลื่อนขึ้น/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/แสดงรายการล่าสุด/);
    expect(order()).toEqual(orderOf(1, 2, 3, 4));
  });
});

describe('one photo', () => {
  it('becomes the cover, and the other one is not any more', async () => {
    apiRequest.mockResolvedValue(
      three().map((photo, index) => ({ ...photo, isCover: index === 1 })),
    );
    open();
    expect(row(0).queryByRole('button', { name: /ตั้งเป็นรูปปก/ })).toBeNull();
    await userEvent.click(row(1).getByRole('button', { name: /ตั้งเป็นรูปปก/ }));
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      `/api/admin/photos/${uuid(7002)}`,
      expect.objectContaining({ body: { isCover: true } }),
    );
    await waitFor(() => expect(row(1).getByText('รูปปก')).toBeInTheDocument());
    expect(row(0).queryByText('รูปปก')).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it('is deleted for good, only after a question that says so', async () => {
    apiRequest.mockResolvedValue(three().slice(1));
    open();
    const user = userEvent.setup();
    await user.click(row(0).getByRole('button', { name: /^ลบ รูปที่ 1/ }));
    const dialog = screen.getByRole('dialog', { name: 'ลบรูปนี้' });
    expect(dialog).toHaveTextContent(/กู้คืนไม่ได้/);
    // It is the cover: what takes its place.
    expect(dialog).toHaveTextContent(/รูปแรก.*รูปปก/);
    expect(apiRequest).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'ลบถาวร' }));
    expect(apiRequest).toHaveBeenCalledWith(
      'DELETE',
      `/api/admin/photos/${uuid(7001)}`,
      expect.anything(),
    );
    await waitFor(() => expect(order()).toEqual(orderOf(2, 3)));
    expect(list()).toHaveFocus();
  });

  it('is kept after "ยกเลิก", with the focus back at its button', async () => {
    open();
    const user = userEvent.setup();
    await user.click(row(1).getByRole('button', { name: /^ลบ รูปที่ 2/ }));
    await user.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(rows()).toHaveLength(3);
    expect(row(1).getByRole('button', { name: /^ลบ รูปที่ 2/ })).toHaveFocus();
  });

  it('that is gone already counts as deleted', async () => {
    apiRequest.mockImplementation((method) =>
      method === 'DELETE'
        ? Promise.reject(new ApiError(404, 'NOT_FOUND', 'x'))
        : Promise.resolve(makeRoomRecord({ photos: three().slice(1) })),
    );
    open();
    await userEvent.click(row(0).getByRole('button', { name: /^ลบ รูปที่ 1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'ลบถาวร' }));
    await waitFor(() => expect(order()).toEqual(orderOf(2, 3)));
  });

  it('is edited in the same dialog', async () => {
    apiRequest.mockResolvedValue(
      three().map((photo) => (photo.id === uuid(7002) ? { ...photo, caption: 'ใหม่' } : photo)),
    );
    open();
    const user = userEvent.setup();
    await user.click(row(1).getByRole('button', { name: /^แก้ไข รูปที่ 2/ }));
    const caption = screen.getByRole('textbox', { name: /^คำบรรยาย/ });
    await user.clear(caption);
    await user.type(caption, 'ใหม่');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(row(1).getByText('ใหม่')).toBeInTheDocument());
    expect(row(1).getByRole('button', { name: /^แก้ไข รูปที่ 2/ })).toHaveFocus();
  });
});

describe('adding', () => {
  it('sends each file with the chosen category, and shows them in the list', async () => {
    let stored = three();
    uploadRequest.mockImplementation(() => {
      stored = [...stored, makePhoto(stored.length + 1, { category: 'VIEW' })];
      return Promise.resolve(stored);
    });
    open();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole('combobox', { name: /^หมวดของรูป/ }), 'วิว');
    await user.upload(input(), [makePicture('a.jpg'), makePicture('b.jpg')]);
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(uploadRequest).toHaveBeenCalledTimes(2);
    const [method, path, options] = uploadRequest.mock.calls[0] ?? [];
    const body = options?.body;
    expect([method, path]).toEqual(['POST', `/api/admin/rooms/${uuid(301)}/photos`]);
    expect((body?.get('file') as File).name).toBe('a.jpg');
    expect(body?.get('category')).toBe('VIEW');
    expect(screen.getByText('เพิ่มรูปแล้ว 2 รูป')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows the progress of each file, and lets those that wait be dropped', async () => {
    let progress: (sent: number) => void = () => undefined;
    uploadRequest.mockImplementation((_method, _path, { onProgress }) => {
      progress = onProgress;
      return new Promise(() => undefined);
    });
    open();
    const user = userEvent.setup();
    await user.upload(input(), [makePicture('a.jpg'), makePicture('b.jpg'), makePicture('c.jpg')]);
    const queue = await screen.findByRole('list', { name: 'รูปที่กำลังเพิ่ม' });
    expect(within(queue).queryByRole('progressbar', { name: /b\.jpg/ })).toBeNull();
    act(() => progress(0.42));
    const bar = within(queue).getByRole('progressbar', { name: /a\.jpg/ });
    expect(bar).toHaveAttribute('value', '42');
    act(() => progress(1));
    expect(within(queue).queryByRole('progressbar')).toBeNull();
    expect(queue).toHaveTextContent(/ส่งครบแล้ว/);
    expect(screen.getByText(/กำลังส่งรูปที่ 1 จาก 3/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ไม่ส่ง a.jpg' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ไม่ส่ง b.jpg' }));
    expect(queue).not.toHaveTextContent('b.jpg');
    // The photos there are can be changed when all are in.
    expect(row(0).getByRole('button', { name: /^ลบ รูปที่ 1/ })).toBeDisabled();
  });

  it('names the file and the reason of each failure, with a way to try again', async () => {
    uploadRequest.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'x'));
    apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    open();
    const user = userEvent.setup();
    await user.upload(input(), [
      makePicture('IMG_1.heic', [
        0,
        0,
        0,
        24,
        ...[...'ftypheic'].map((letter) => letter.charCodeAt(0)),
      ]),
      makePicture('a.jpg'),
    ]);
    const queue = await screen.findByRole('list', { name: 'รูปที่กำลังเพิ่ม' });
    expect(queue).toHaveTextContent(/IMG_1\.heic.*HEIC/);
    const again = await screen.findByRole('button', { name: 'ลองใหม่ a.jpg' });
    expect(screen.queryByRole('button', { name: 'ลองใหม่ IMG_1.heic' })).toBeNull();

    apiRequest.mockResolvedValue(makeRoomRecord({ photos: three() }));
    uploadRequest.mockResolvedValue([...three(), makePhoto(4)]);
    await user.click(again);
    await waitFor(() => expect(rows()).toHaveLength(4));
    await user.click(screen.getByRole('button', { name: 'เอาออก IMG_1.heic' }));
    expect(screen.queryByText('IMG_1.heic')).toBeNull();
  });

  it('says how many fit before it sends anything', async () => {
    open(Array.from({ length: 19 }, (_, index) => makePhoto(index + 1)));
    const user = userEvent.setup();
    await user.upload(input(), [makePicture('a.jpg'), makePicture('b.jpg')]);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/เลือกมา 2 รูป แต่ใส่ได้อีก 1 รูป/);
    expect(uploadRequest).not.toHaveBeenCalled();
    uploadRequest.mockReturnValue(new Promise(() => undefined));
    await user.click(within(alert).getByRole('button', { name: 'ส่งเฉพาะรูปแรก' }));
    expect(uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('is not possible with 20 photos, and says why', () => {
    open(Array.from({ length: 20 }, (_, index) => makePhoto(index + 1)));
    expect(input()).toBeDisabled();
    expect(screen.getByText(/ครบ 20 รูปแล้ว/)).toBeInTheDocument();
  });
});

describe('closing during an upload', () => {
  it('asks first; then the rest is not sent, and the page is told how it ended', async () => {
    let answer: () => void = () => undefined;
    uploadRequest.mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve([...three(), makePhoto(4)]))),
    );
    const { unmount } = open();
    const user = userEvent.setup();
    await user.upload(input(), [makePicture('a.jpg'), makePicture('b.jpg')]);
    await screen.findByText(/กำลังส่งรูปที่ 1 จาก 2/);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'งานยังไม่เสร็จ' })).toHaveTextContent(/จะไม่ถูกส่ง/);
    await user.click(screen.getByRole('button', { name: 'ปิดเลย' }));
    expect(onClose).toHaveBeenCalled();
    unmount();
    answer();
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith('เพิ่มรูปแล้ว 1 รูป ไม่ได้ส่ง 1 รูป', true));
    expect(uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('asks nothing when nothing is on its way', async () => {
    open();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });
});
