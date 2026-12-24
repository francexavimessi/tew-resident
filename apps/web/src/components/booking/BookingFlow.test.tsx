import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveDraft } from '@/lib/booking-draft';
import { readPending, savePending } from '@/lib/pending-request';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';
import { makeRoom } from '@/test/room-fixtures';

import { BookingFlow } from './BookingFlow';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), uploadRequest: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: mocks.uploadRequest }));

const pending = (subject = '301') => ({
  verificationId: REQUEST_ID,
  maskedEmail: 'so***@example.com',
  codeSentAt: Date.now(),
  subject,
});
const setup = (props: Partial<ComponentProps<typeof BookingFlow>> = {}) =>
  render(
    <BookingFlow
      room={makeRoom()}
      isAvailable
      requiresSlip={false}
      siteKey={TEST_SITE_KEY}
      moveIn={{ first: '2026-12-24', last: '2027-12-24' }}
      contact={CONTACT}
      summary={<p>สรุปราคา</p>}
      unavailable={<p>ห้องไม่ว่าง</p>}
      {...props}
    />,
  );
const step = () => screen.queryByRole('heading', { name: 'กรอกรหัสจากอีเมล' });
const name = () => screen.getByLabelText<HTMLInputElement>('ชื่อ-นามสกุล');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fakeTurnstile();
  mocks.apiRequest.mockReset().mockResolvedValue({ status: 'PENDING' });
  mocks.uploadRequest.mockReset();
  mocks.refresh.mockReset();
});
afterEach(() => {
  delete window.turnstile;
});

describe('BookingFlow', () => {
  it('begins with the form, in three steps without an account', () => {
    const { container } = setup();
    expect(name()).toBeVisible();
    expect(container).toHaveTextContent('ขั้นที่ 1 จาก 3');
    expect(container).toHaveTextContent('ไม่ต้องสมัครสมาชิก');
  });

  it('is at the step of the code again after a reload, or after LINE closed the page', () => {
    savePending('booking', pending());
    sessionStorage.clear();
    const { container } = setup();
    expect(step()).toBeVisible();
    expect(container).toHaveTextContent('ขั้นที่ 2 จาก 3');
    expect(container).toHaveTextContent('ห้องยังไม่ถูกกันไว้');
    expect(name()).not.toBeVisible();
  });

  it('shows the form of another room, and leaves the waiting one alone', () => {
    savePending('booking', pending('999'));
    setup();
    expect(step()).not.toBeInTheDocument();
    expect(name()).toBeVisible();
  });

  it('goes back to the form as it was, to correct the email', () => {
    savePending('booking', pending());
    setup();
    fireEvent.change(name(), { target: { value: 'สมหญิง ใจดี' } });
    fireEvent.click(screen.getByRole('button', { name: 'แก้ไขอีเมลหรือข้อมูล' }));
    expect(name()).toBeVisible();
    expect(name()).toHaveValue('สมหญิง ใจดี');
    expect(readPending('booking')).toBeNull();
  });

  it('keeps nothing once the booking is made', async () => {
    savePending('booking', pending());
    setup();
    mocks.apiRequest.mockImplementation((_: string, path: string) =>
      Promise.resolve(
        path.endsWith('/confirm') ? { outcome: 'BOOKING_CREATED' } : { bookings: [], visits: [] },
      ),
    );
    fireEvent.input(screen.getByRole('textbox', { name: /รหัส/ }), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองห้อง 301 แล้ว' })).toBeVisible();
    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
    expect(screen.queryByLabelText('ชื่อ-นามสกุล')).not.toBeInTheDocument();
  });

  it('is about the room that was chosen instead of a taken one, to the end', async () => {
    saveDraft({
      contactName: 'สมหญิง ใจดี',
      contactPhone: '0812345678',
      contactEmail: 'a@example.com',
      moveInDate: '2027-01-05',
      hadSlip: false,
    });
    savePending('booking', pending());
    setup({ room: makeRoom({ status: 'RESERVED' }), isAvailable: false });
    const page = () => screen.getByRole('heading', { level: 1 });
    const back = () => screen.getByRole('link', { name: /กลับไปที่ห้อง/ });
    expect(page()).toHaveTextContent('จองห้อง 301');
    expect(back()).toHaveAttribute('href', '/rooms/301');

    const other = makeRoom({ number: '402', typeName: 'พัดลม', rentSatang: 320_000 });
    mocks.apiRequest.mockResolvedValue({ outcome: 'ROOM_NOT_AVAILABLE', alternatives: [other] });
    fireEvent.input(screen.getByRole('textbox', { name: /รหัส/ }), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
    fireEvent.click(await screen.findByRole('button', { name: /จองห้อง 402/ }));
    expect(page()).toHaveTextContent('จองห้อง 402');
    const line = screen.getByText(/พัดลม · 3,200/);
    expect(line).toHaveTextContent('ว่าง');
    expect(back()).toHaveAttribute('href', '/rooms/402');

    mocks.uploadRequest.mockResolvedValue({ outcome: 'BOOKING_CREATED' });
    mocks.apiRequest.mockResolvedValue({ bookings: [], visits: [] });
    fireEvent.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    fireEvent.click(screen.getByRole('button', { name: 'จองห้อง 402' }));
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองห้อง 402 แล้ว' })).toBeVisible();
    expect(page()).toHaveTextContent('จองห้อง 402');
    expect(line).toHaveTextContent('ติดจอง');
    expect(document.body).not.toHaveTextContent('301');
  });

  it.each([
    ['BOOKING_CREATED', 'ส่งคำขอจองห้อง 301 แล้ว'],
    ['ROOM_NOT_AVAILABLE', 'ห้องนี้เพิ่งถูกจอง'],
    ['NOT_COMPLETED', 'ยืนยันอีเมลแล้ว แต่ยังไม่ได้จอง'],
  ])('shows %s when the link was pressed on another device', async (outcome, title) => {
    vi.useFakeTimers();
    try {
      savePending('booking', pending());
      mocks.apiRequest.mockResolvedValue({ status: 'VERIFIED', outcome });
      const { container } = setup();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole('heading', { name: title })).toBeVisible();
      expect(localStorage).toHaveLength(0);
      // The badge above the result comes from the server, and still said that the room is free.
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      if (outcome === 'BOOKING_CREATED') {
        // This browser has no session: it says how to get to the booking.
        expect(container).toHaveTextContent('ลิงก์ในอีเมล');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the page of a room that is not free, unless its request waits here', () => {
    const { unmount } = setup({ isAvailable: false });
    expect(screen.getByText('ห้องไม่ว่าง')).toBeVisible();
    expect(screen.queryByLabelText('ชื่อ-นามสกุล')).not.toBeInTheDocument();
    unmount();
    savePending('booking', pending());
    setup({ isAvailable: false });
    expect(step()).toBeVisible();
    expect(screen.queryByText('ห้องไม่ว่าง')).not.toBeInTheDocument();
  });
});
