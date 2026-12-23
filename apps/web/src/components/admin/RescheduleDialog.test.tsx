import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeAdminVisit } from '@/test/admin-visit-fixtures';
import { makeSlot } from '@/test/visit-fixtures';

import { AdminDialog } from './AdminDialog';
import { RescheduleDialog } from './RescheduleDialog';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest: vi.fn<(method: string, path: string) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

let slots: VisitSlot[];
const onMove = vi.fn<(startsAt: string) => Promise<void>>();
async function open() {
  const view = render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <RescheduleDialog visit={makeAdminVisit()} onMove={onMove} onBack={vi.fn()} />
    </AdminDialog>,
  );
  await waitFor(() => expect(screen.queryByText(/^กำลังโหลด/)).toBeNull());
  return view;
}
const radio = (name: string | RegExp) => screen.getByRole('radio', { name });
const submit = () => userEvent.click(screen.getByRole('button', { name: 'เลื่อนนัด' }));
const eleven = makeSlot('2026-12-25', '11:00');

beforeEach(() => {
  // The viewing itself is at 10:00.
  slots = [
    makeSlot('2026-12-25', '10:00', 1),
    makeSlot('2026-12-25', '10:30', 0),
    eleven,
    makeSlot('2026-12-26', '10:00', 1),
  ];
  onMove.mockReset().mockResolvedValue(undefined);
  apiRequest.mockReset().mockImplementation(() => Promise.resolve({ slots }));
});

describe('RescheduleDialog (AC-56)', () => {
  it('does not let anybody choose a full slot, and does not offer the one it is in', async () => {
    await open();
    expect(apiRequest).toHaveBeenCalledWith('GET', '/api/public/visit-slots', expect.anything());
    expect(screen.getByRole('dialog')).toHaveTextContent('วันศุกร์ 25 ธ.ค. 10:00 น.');
    expect(radio('10:30 น. เต็ม')).toBeDisabled();
    expect(screen.queryByRole('radio', { name: /^10:00/ })).toBeNull();
    await userEvent.click(radio('10:30 น. เต็ม'));
    await submit();
    expect(onMove).not.toHaveBeenCalled();
    expect(screen.getByRole('radiogroup', { name: /^รอบ/ })).toHaveFocus();
    expect(screen.getByText('กรุณาเลือกรอบนัด')).toBeVisible();
  });

  it('begins with the day it is on, or the first with a free slot', async () => {
    slots = [makeSlot('2026-12-24', '15:00'), ...slots];
    const { unmount } = await open();
    expect(radio(/25 ธ\.ค\./)).toBeChecked();
    unmount();
    slots = slots.filter((slot) => slot !== eleven);
    await open();
    expect(radio(/24 ธ\.ค\./)).toBeChecked();
  });

  it('moves to the slot that is chosen, once', async () => {
    onMove.mockReturnValue(new Promise(() => undefined));
    await open();
    await userEvent.click(radio(/^11:00/));
    await userEvent.dblClick(screen.getByRole('button', { name: 'เลื่อนนัด' }));
    expect(onMove.mock.calls).toEqual([[eleven.startsAt]]);
  });

  it('never sends a slot of a day that is not shown', async () => {
    await open();
    await userEvent.click(radio(/^11:00/));
    await userEvent.click(radio(/26 ธ\.ค\./));
    await submit();
    expect(onMove).not.toHaveBeenCalled();
  });

  it('stays when the slot fills up meanwhile: says so and reads the slots again', async () => {
    onMove.mockImplementation(() => {
      slots = slots.map((slot) => (slot === eleven ? { ...slot, remaining: 0 } : slot));
      const message = 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น';
      return Promise.reject(new ApiError(409, 'SLOT_FULL', message, { slotStartsAt: message }));
    });
    await open();
    await userEvent.click(radio(/^11:00/));
    await submit();
    expect(await screen.findByText('รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น')).toBeVisible();
    expect(radio('11:00 น. เต็ม')).toBeDisabled();
    expect(radio('11:00 น. เต็ม')).not.toBeChecked();
    onMove.mockResolvedValue(undefined);
    await userEvent.click(radio(/26 ธ\.ค\./));
    await userEvent.click(radio(/^10:00/));
    await submit();
    expect(onMove).toHaveBeenLastCalledWith(makeSlot('2026-12-26', '10:00').startsAt);
  });

  it('says when no slot is free', async () => {
    slots = [makeSlot('2026-12-25', '10:00', 1), makeSlot('2026-12-25', '10:30', 0)];
    await open();
    expect(screen.getByText('ตอนนี้ไม่มีรอบว่างให้เลื่อนไป')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'เลื่อนนัด' })).toBeNull();
    expect(screen.getByRole('button', { name: 'กลับ' })).toBeVisible();
  });

  it('can try again when the slots cannot be read', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('เชื่อมต่อไม่ได้');
    await userEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByRole('radio', { name: /^11:00/ })).toBeEnabled();
  });
});
