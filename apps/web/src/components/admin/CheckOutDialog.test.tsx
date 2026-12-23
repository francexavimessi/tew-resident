import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeTenancy } from '@/test/admin-booking-fixtures';

import { AdminDialog } from './AdminDialog';
import { CheckOutDialog } from './CheckOutDialog';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<(method: string, path: string, options: { body?: object }) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const tenancy = makeTenancy();
const onDone = vi.fn();
const onConflict = vi.fn();
function open(of = tenancy) {
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <CheckOutDialog tenancy={of} onDone={onDone} onConflict={onConflict} onBack={vi.fn()} />
    </AdminDialog>,
  );
}
const day = () => screen.getByLabelText('วันที่ย้ายออก');
const submit = () => userEvent.click(screen.getByRole('button', { name: 'เช็กเอาต์' }));
const choose = (name: string) => userEvent.click(screen.getByRole('radio', { name }));

beforeEach(() => {
  // 01:00 of the 25th in Bangkok, still the 24th in UTC.
  vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z'), toFake: ['Date'] });
  onDone.mockReset();
  onConflict.mockReset();
  apiRequest.mockReset().mockResolvedValue({ ...tenancy, status: 'ENDED' });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('CheckOutDialog (AC-16)', () => {
  it('asks what the room is afterwards, and chooses nothing itself', async () => {
    open();
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
    await submit();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.getByRole('radiogroup')).toHaveFocus();
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/กรุณาเลือกสถานะห้อง/);
  });

  it('ends today in Bangkok unless another day is chosen', async () => {
    open();
    expect(day()).toHaveValue('2026-12-25');
    await choose('ปิดปรับปรุง');
    await submit();
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      'POST',
      `/api/admin/tenancies/${tenancy.id}/check-out`,
      expect.objectContaining({ body: { endDate: '2026-12-25', roomStatus: 'MAINTENANCE' } }),
    );
    expect(onDone).toHaveBeenCalledWith('เช็กเอาต์ห้อง 301 แล้ว ห้องเป็น “ปิดปรับปรุง”');
  });

  it('refuses a day before the start', async () => {
    open();
    fireEvent.change(day(), { target: { value: '2026-10-31' } });
    await choose('ว่าง');
    await submit();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(day()).toHaveAccessibleDescription(/ไม่ก่อนวันเริ่มสัญญา/);
  });

  it('ends a tenancy that has not started on its first day', () => {
    open(makeTenancy({ startDate: '2027-01-05' }));
    expect(day()).toHaveValue('2027-01-05');
  });

  it('shows at the date what the API says about it', async () => {
    apiRequest.mockRejectedValue(
      new ApiError(400, 'VALIDATION', 'x', { endDate: 'วันย้ายออกต้องไม่เกินวันนี้' }),
    );
    open();
    await choose('ว่าง');
    await submit();
    expect(day()).toHaveAccessibleDescription(/ไม่เกินวันนี้/);
  });

  it('hands over a tenancy that has ended meanwhile', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'สัญญานี้สิ้นสุดไปแล้ว'));
    open();
    await choose('ว่าง');
    await submit();
    expect(onConflict).toHaveBeenCalledWith('สัญญานี้สิ้นสุดไปแล้ว');
  });

  it('without an answer finds that it has ended', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce({ ...tenancy, status: 'ENDED' });
    open();
    await choose('ว่าง');
    await submit();
    expect(onDone).toHaveBeenCalled();
    expect(apiRequest.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1);
  });
});
