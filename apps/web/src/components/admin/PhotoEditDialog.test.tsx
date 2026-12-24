import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePhoto, uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { PhotoEditDialog } from './PhotoEditDialog';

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

const onSaved = vi.fn();
const read = vi.fn<() => Promise<AdminPhoto[]>>();
function open(photo = makePhoto(2)) {
  render(
    <AdminDialog isOpen onClose={() => undefined}>
      <PhotoEditDialog
        photo={photo}
        name="รูปที่ 2"
        defaultAlt={(category) =>
          category === 'BATHROOM' ? 'ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ' : 'ห้อง 301 แอร์ 24 ตร.ม.'
        }
        read={read}
        onSaved={onSaved}
        onBack={() => undefined}
      />
    </AdminDialog>,
  );
}
const alt = () => screen.getByRole('textbox', { name: /^คำอธิบายรูป/ });
const save = () => userEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
const sent = () => apiRequest.mock.calls[0]?.[2].body;

beforeEach(() => {
  onSaved.mockReset();
  read.mockReset();
  apiRequest.mockReset().mockResolvedValue([makePhoto(1), makePhoto(2)]);
});

describe('PhotoEditDialog', () => {
  it('shows the text the site uses while the field is empty', () => {
    open();
    expect(alt()).toHaveValue('');
    expect(alt()).toHaveAttribute('placeholder', 'ห้อง 301 แอร์ 24 ตร.ม.');
    expect(alt()).toHaveAccessibleDescription(/เว้นว่าง.*ห้อง 301 แอร์ 24 ตร\.ม\./);
  });

  it('follows the category that is chosen', async () => {
    open();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'หมวด' }), 'ห้องน้ำ');
    expect(alt()).toHaveAttribute('placeholder', 'ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ');
  });

  it('an emptied text goes back to the default', async () => {
    open(makePhoto(2, { altText: 'ห้องสว่าง' }));
    expect(alt()).toHaveValue('ห้องสว่าง');
    await userEvent.clear(alt());
    await save();
    expect(apiRequest).toHaveBeenCalledWith(
      'PATCH',
      `/api/admin/photos/${uuid(7002)}`,
      expect.anything(),
    );
    expect(sent()).toMatchObject({ altText: null });
    expect(onSaved).toHaveBeenCalledWith([makePhoto(1), makePhoto(2)]);
  });

  it('refuses a text that is too long, at its field', async () => {
    open();
    await userEvent.click(alt());
    await userEvent.paste('ก'.repeat(201));
    await save();
    expect(alt()).toHaveAccessibleDescription(/200 ตัวอักษร/);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('says that the photo was deleted meanwhile', async () => {
    apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    open();
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('รูปนี้ถูกลบไปแล้ว จึงไม่ได้บันทึก');
  });

  it('without an answer looks whether it was saved', async () => {
    apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    const now = [makePhoto(1), makePhoto(2, { altText: 'ใหม่' })];
    read.mockResolvedValue(now);
    open();
    await userEvent.type(alt(), 'ใหม่');
    await save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(now));
  });
});
