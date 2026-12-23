import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeAdminBooking } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { CheckInDialog } from './CheckInDialog';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<(method: string, path: string, options: { body?: object }) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const booking = makeAdminBooking({ status: 'APPROVED', holdExpiresAt: null });
const answer = (account: string) => ({ tenancyId: uuid(601), userId: uuid(701), account });
const onCheckedIn = vi.fn();
const onConflict = vi.fn();

function open(of = booking) {
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <CheckInDialog
        booking={of}
        onCheckedIn={onCheckedIn}
        onConflict={onConflict}
        onBack={vi.fn()}
      />
    </AdminDialog>,
  );
}
const water = () => screen.getByRole('textbox', { name: 'เลขมิเตอร์น้ำเริ่มต้น' });
const electric = () => screen.getByRole('textbox', { name: 'เลขมิเตอร์ไฟเริ่มต้น' });
const submit = () => userEvent.click(screen.getByRole('button', { name: 'เช็กอิน' }));
async function fill() {
  await userEvent.type(water(), '12');
  await userEvent.type(electric(), '3,456');
}
const posts = () => apiRequest.mock.calls.filter(([method]) => method === 'POST');

beforeEach(() => {
  onCheckedIn.mockReset();
  onConflict.mockReset();
  apiRequest.mockReset().mockResolvedValue(answer('CREATED'));
});

describe('CheckInDialog (AC-15)', () => {
  it('says where the link for the password goes', () => {
    open();
    expect(screen.getByRole('dialog')).toHaveTextContent(`ระบบจะส่งลิงก์ตั้งรหัสผ่านไปที่ ${BOOKER.email}`);
    expect(screen.queryByText(/ยังไม่เคยยืนยันอีเมล/)).toBeNull();
  });

  it('asks for more care with an email that nobody has verified', () => {
    open(makeAdminBooking({ status: 'APPROVED', source: 'ADMIN', emailVerifiedAt: null }));
    expect(screen.getByText(/ยังไม่เคยยืนยันอีเมล/)).toBeInTheDocument();
  });

  it('needs both meter readings', async () => {
    open();
    await submit();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(water()).toHaveFocus();
    expect(water()).toHaveAccessibleDescription(/จำนวนเต็ม/);
    expect(electric()).toHaveAccessibleDescription(/จำนวนเต็ม/);
  });

  it.each(['-1', '1.5', 'x', '99999999'])('refuses the reading %s', async (typed) => {
    open();
    await fill();
    await userEvent.clear(water());
    await userEvent.type(water(), typed);
    await submit();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(water()).toBeInvalid();
    expect(electric()).toBeValid();
  });

  it('needs a start date', async () => {
    open();
    await fill();
    fireEvent.change(screen.getByLabelText('วันเริ่มสัญญา'), { target: { value: '' } });
    await submit();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.getByLabelText('วันเริ่มสัญญา')).toBeInvalid();
  });

  it('starts on the day of the booking, unless that is changed, with the readings', async () => {
    open();
    await fill();
    await submit();
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      'POST',
      `/api/admin/bookings/${booking.id}/check-in`,
      expect.objectContaining({
        body: { startDate: '2027-01-05', startWaterReading: 12, startElectricReading: 3456 },
      }),
    );
    expect(onCheckedIn).toHaveBeenCalledWith('CREATED');
  });

  it('shows why the API refuses, and keeps the readings', async () => {
    apiRequest.mockRejectedValue(
      new ApiError(409, 'ACTIVE_TENANCY_EXISTS', 'ผู้อาศัยคนนี้ยังมีสัญญาเช่าห้องอื่นอยู่'),
    );
    open();
    await fill();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังมีสัญญาเช่าห้องอื่นอยู่');
    expect(water()).toHaveValue('12');
    expect(onCheckedIn).not.toHaveBeenCalled();
  });

  it('without an answer finds the check-in, and that nobody knows about the account', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce({ ...booking, status: 'CHECKED_IN' });
    open();
    await fill();
    await submit();
    expect(onCheckedIn).toHaveBeenCalledWith(null);
    expect(posts()).toHaveLength(1);
  });

  it('without an answer finds that the booking was cancelled instead', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce({ ...booking, status: 'CANCELLED' });
    open();
    await fill();
    await submit();
    expect(onConflict).toHaveBeenCalled();
    expect(onCheckedIn).not.toHaveBeenCalled();
  });

  it('hands over a booking that somebody else has changed', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'การจองนี้เช็กอินไปแล้ว'));
    open();
    await fill();
    await submit();
    expect(onConflict).toHaveBeenCalledWith('การจองนี้เช็กอินไปแล้ว');
  });
});
