import type { Settings } from '@tew-resident/shared/schemas/settings';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePicture, uuid } from '@/test/admin-fixtures';
import { makeSettings } from '@/test/settings-fixtures';

import { HeroImagesManager } from './HeroImagesManager';
import { SettingPicture } from './SettingPicture';
import { SettingsProvider } from './settings-state';

const api = vi.hoisted(() => ({ request: vi.fn(), upload: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: api.upload }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const revoke = vi.fn();
const QR = `/api/files/${uuid(61)}`;
const NEW_QR = `/api/files/${uuid(62)}`;
const show = (settings: Settings, part: React.ReactNode) =>
  render(
    <SettingsProvider settings={settings}>
      {(unsaved) => (
        <>
          {part}
          <p>{unsaved.size > 0 ? 'ยังไม่บันทึก' : 'บันทึกครบ'}</p>
        </>
      )}
    </SettingsProvider>,
  );
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const choose = (label: RegExp, file = makePicture()) =>
  userEvent.upload(screen.getByLabelText(label), file, { applyAccept: false });

beforeEach(() => {
  api.request.mockReset();
  api.upload.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = revoke.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('SettingPicture: the QR of payments (AC-44)', () => {
  it('shows the picture first, and sends it only after a second look', async () => {
    api.upload.mockResolvedValue(makeSettings({ paymentQrUrl: QR }));
    show(makeSettings(), <SettingPicture kind="qr" />);
    await choose(/^เลือกรูป QR/);
    expect(await screen.findByRole('img', { name: /รูปที่เลือก/ })).toHaveAttribute('src', 'blob:test');
    expect(screen.getByText('ยังไม่บันทึก')).toBeInTheDocument();
    expect(api.upload).not.toHaveBeenCalled();

    await press('ใช้รูปนี้');
    const [method, path, { body }] = api.upload.mock.calls[0] as [
      string,
      string,
      { body: FormData },
    ];
    expect([method, path]).toEqual(['PUT', '/api/admin/settings/payment-qr']);
    expect(body.get('file')).toBeInstanceOf(File);
    expect(await screen.findByText('บันทึกรูป QR แล้ว')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'รูป QR ที่ใช้อยู่' })).toHaveAttribute('src', QR);
    expect(screen.getByText('บันทึกครบ')).toBeInTheDocument();
    expect(revoke).toHaveBeenCalled();
  });

  it('refuses a file that is no picture', async () => {
    show(makeSettings(), <SettingPicture kind="qr" />);
    await choose(/^เลือกรูป QR/, makePicture('qr.pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]));
    expect(await screen.findByRole('alert')).toHaveTextContent('JPG');
    expect(screen.queryByRole('button', { name: 'ใช้รูปนี้' })).toBeNull();
  });

  it('without an answer looks whether another picture is there', async () => {
    api.upload.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    api.request.mockResolvedValue(makeSettings({ paymentQrUrl: NEW_QR }));
    show(makeSettings({ paymentQrUrl: QR }), <SettingPicture kind="qr" />);
    await choose(/^เปลี่ยนรูป QR/);
    await userEvent.click(await screen.findByRole('button', { name: 'ใช้รูปนี้' }));
    expect(api.upload).toHaveBeenCalledOnce();
    expect(screen.getByRole('img', { name: 'รูป QR ที่ใช้อยู่' })).toHaveAttribute('src', NEW_QR);
  });

  it('asks before the picture is deleted', async () => {
    api.request.mockResolvedValue(makeSettings());
    show(makeSettings({ paymentQrUrl: QR }), <SettingPicture kind="qr" />);
    await press('ลบรูป QR');
    expect(api.request).not.toHaveBeenCalled();
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'ลบถาวร' }),
    );
    expect(api.request).toHaveBeenCalledExactlyOnceWith(
      'DELETE',
      '/api/admin/settings/payment-qr',
      expect.anything(),
    );
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('SettingPicture: the logo', () => {
  it('is shown in a size that the site serves', () => {
    const src = `/media/${uuid(63)}`;
    show(makeSettings({ logo: { src, alt: 'โลโก้' } }), <SettingPicture kind="logo" />);
    const { src: shown } = screen.getByRole<HTMLImageElement>('img');
    expect(shown).not.toBe(new URL(src, window.location.href).href);
    expect(shown).toContain(uuid(63));
  });
});

describe('HeroImagesManager (AC-31)', () => {
  const image = (n: number) => ({ id: uuid(n), src: `/media/${uuid(n)}`, altText: `ภาพ ${n}` });

  it('wants to know what the picture shows, then sends both', async () => {
    api.upload.mockResolvedValue(makeSettings({ heroImages: [image(71)] }));
    show(makeSettings(), <HeroImagesManager />);
    await choose(/^เลือกรูปหอพัก/);
    await userEvent.click(await screen.findByRole('button', { name: 'เพิ่มรูปนี้' }));
    const alt = screen.getByRole('textbox', { name: /^ในรูปมีอะไร/ });
    expect(alt).toHaveAccessibleDescription(/กรุณากรอก/);
    expect(api.upload).not.toHaveBeenCalled();

    await userEvent.type(alt, 'ด้านหน้าหอพัก');
    await press('เพิ่มรูปนี้');
    const [, path, { body }] = api.upload.mock.calls[0] as [string, string, { body: FormData }];
    expect(path).toBe('/api/admin/settings/hero-images');
    expect([...body.keys()]).toEqual(['altText', 'file']);
    expect(body.get('altText')).toBe('ด้านหน้าหอพัก');
    expect(await screen.findByRole('img', { name: 'ภาพ 71' })).toBeInTheDocument();
  });

  it('puts another picture first', async () => {
    api.request.mockResolvedValue(makeSettings({ heroImages: [image(72), image(71)] }));
    show(makeSettings({ heroImages: [image(71), image(72)] }), <HeroImagesManager />);
    await userEvent.click(screen.getAllByRole('button', { name: /ลง/ })[0]!);
    expect(api.request.mock.calls[0]).toEqual([
      'PUT',
      '/api/admin/settings/hero-images/order',
      expect.objectContaining({ body: { ids: [uuid(72), uuid(71)] } }),
    ]);
    expect(screen.getAllByRole('img')[0]).toHaveAccessibleName('ภาพ 72');
  });

  it('changes the text, and deletes after a question', async () => {
    api.request.mockResolvedValue(makeSettings({ heroImages: [{ ...image(71), altText: 'สวน' }] }));
    show(makeSettings({ heroImages: [image(71)] }), <HeroImagesManager />);
    await press('แก้ไข รูปที่ 1');
    const field = screen.getByRole('textbox', { name: /^ในรูปมีอะไร/ });
    await userEvent.clear(field);
    await userEvent.type(field, 'สวน');
    await press('บันทึก');
    expect(api.request.mock.calls[0]).toEqual([
      'PATCH',
      `/api/admin/settings/hero-images/${uuid(71)}`,
      expect.objectContaining({ body: { altText: 'สวน' } }),
    ]);

    api.request.mockResolvedValue(makeSettings());
    await press('แก้ไข รูปที่ 1');
    await press('ลบรูปนี้');
    expect(api.request).toHaveBeenCalledOnce();
    await press('ลบถาวร');
    expect(api.request.mock.calls[1]?.[0]).toBe('DELETE');
    expect(screen.queryByRole('img')).toBeNull();
  });
});
