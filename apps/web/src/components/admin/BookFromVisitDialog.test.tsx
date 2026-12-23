import type { AdminVisitDetail } from '@tew-resident/shared/schemas/visits';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeAdminBooking } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { makeAdminVisit, makeVisitedRoom, VISIT_ID } from '@/test/admin-visit-fixtures';

import { AdminDialog } from './AdminDialog';
import { BookFromVisitDialog } from './BookFromVisitDialog';

const { apiRequest, goTo } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
  goTo: vi.fn<(path: string) => Promise<never>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo }));

/** What the API has now. */
let visit: AdminVisitDetail;
let booking = makeAdminBooking();
let book: (body: Record<string, unknown> | undefined) => Promise<unknown>;
const sent = () =>
  apiRequest.mock.calls
    .filter(([method]) => method === 'POST')
    .map(([, path, { body }]) => [path, body]);

const onConflict = vi.fn();
function open(overrides: Partial<AdminVisitDetail> = {}) {
  visit = makeAdminVisit({ status: 'ATTENDED', hasStarted: true, ...overrides });
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <BookFromVisitDialog visit={visit} onConflict={onConflict} onBack={vi.fn()} />
    </AdminDialog>,
  );
}
const room = (number: string) => screen.getByRole('radio', { name: new RegExp(`^ห้อง ${number}`) });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
async function fill() {
  await userEvent.click(room('302'));
  fireEvent.change(screen.getByLabelText('วันที่จะเข้าพัก'), { target: { value: '2027-01-05' } });
}
const path = `/api/admin/visits/${VISIT_ID}/book`;
const body = { roomId: uuid(302), moveInDate: '2027-01-05' };
const refuse = (code: string, message = 'x') => Promise.reject(new ApiError(409, code, message));
const lost = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));

beforeEach(() => {
  onConflict.mockReset();
  goTo.mockReset().mockReturnValue(new Promise<never>(() => undefined));
  booking = makeAdminBooking({ id: uuid(502), roomNumber: '302', source: 'VISIT' });
  book = () => Promise.resolve(booking);
  apiRequest.mockReset().mockImplementation((method, to, options) => {
    if (method === 'POST') return book(options.body);
    return Promise.resolve(to.startsWith('/api/admin/bookings/') ? booking : visit);
  });
});

describe('BookFromVisitDialog (AC-56)', () => {
  it('offers the rooms of the viewing and no other, and only free ones can be chosen', () => {
    open({
      rooms: [
        makeVisitedRoom('301', 'RESERVED'),
        makeVisitedRoom('302'),
        makeVisitedRoom('303', null),
        makeVisitedRoom('304'),
      ],
    });
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(room('301')).toBeDisabled();
    expect(room('301')).toHaveAccessibleDescription(/ติดจอง/);
    expect(room('303')).toBeDisabled();
    expect(room('303')).toHaveAccessibleDescription(/เก็บห้องแล้ว/);
    expect(room('302')).toBeEnabled();
    expect(room('302')).not.toBeChecked();
  });

  it('needs a room and a day', async () => {
    open();
    await press('จองให้เลย');
    expect(sent()).toEqual([]);
    expect(screen.getByText('กรุณาเลือกห้อง')).toBeVisible();
    expect(screen.getByLabelText('วันที่จะเข้าพัก')).toBeInvalid();
  });

  it('has chosen the room when only one is free', () => {
    open({ rooms: [makeVisitedRoom('301', 'OCCUPIED'), makeVisitedRoom('302')] });
    expect(room('302')).toBeChecked();
  });

  it('says when no room of it is free', () => {
    open({ rooms: [makeVisitedRoom('301', 'OCCUPIED')] });
    expect(screen.getByText(/ไม่มีห้องในนัดนี้ที่ว่าง/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'จองให้เลย' })).toBeNull();
  });

  it('books once and opens the booking', async () => {
    open();
    await fill();
    await userEvent.dblClick(screen.getByRole('button', { name: 'จองให้เลย' }));
    expect(sent()).toEqual([[path, body]]);
    expect(goTo.mock.calls).toEqual([[`/admin/bookings?id=${uuid(502)}`]]);
    // Still busy while the next page loads.
    await userEvent.click(screen.getByRole('button', { name: /กำลังบันทึก/ }));
    expect(sent()).toHaveLength(1);
  });

  it('books for a blocked contact only after the admin has confirmed it', async () => {
    book = (typed) =>
      typed?.confirmBlocked === true ? Promise.resolve(booking) : refuse('CONTACT_BLOCKED');
    open();
    await fill();
    await press('จองให้เลย');
    expect(await screen.findByRole('heading', { name: 'ผู้ติดต่อนี้ถูกบล็อกอยู่' })).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveTextContent(BOOKER.email);
    expect(sent()).toEqual([[path, body]]);
    await press('กลับไปแก้ไข');
    expect(room('302')).toBeChecked();
    expect(screen.getByLabelText('วันที่จะเข้าพัก')).toHaveValue('2027-01-05');
    await press('จองให้เลย');
    await userEvent.dblClick(await screen.findByRole('button', { name: 'ยืนยันจองให้' }));
    expect(sent()).toEqual([
      [path, body],
      [path, body],
      [path, { ...body, confirmBlocked: true }],
    ]);
    expect(goTo).toHaveBeenCalledTimes(1);
  });

  it('reads the rooms again when the room was taken, and keeps the day', async () => {
    book = () => {
      visit = { ...visit, rooms: [makeVisitedRoom('301'), makeVisitedRoom('302', 'RESERVED')] };
      return refuse('ROOM_NOT_AVAILABLE', 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น');
    };
    open();
    await fill();
    await press('จองให้เลย');
    expect(await screen.findByText('ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น')).toBeVisible();
    await waitFor(() => expect(room('302')).toBeDisabled());
    expect(room('302')).not.toBeChecked();
    expect(screen.getByLabelText('วันที่จะเข้าพัก')).toHaveValue('2027-01-05');
  });

  it('goes back to the viewing when the contact has a booking already', async () => {
    book = () => refuse('ACTIVE_BOOKING_EXISTS', 'อีเมลนี้มีการจองที่ยังดำเนินการอยู่ 1 รายการ');
    open();
    await fill();
    await press('จองให้เลย');
    expect(onConflict).toHaveBeenCalledExactlyOnceWith('อีเมลนี้มีการจองที่ยังดำเนินการอยู่ 1 รายการ');
  });

  it('without an answer finds the booking it made, and makes no second one', async () => {
    book = () => {
      visit = { ...visit, bookingId: booking.id };
      return lost();
    };
    open();
    await fill();
    await press('จองให้เลย');
    expect(goTo).toHaveBeenCalledWith(`/admin/bookings?id=${booking.id}`);
    expect(sent()).toHaveLength(1);
  });

  it('without an answer does not take the booking of somebody else for its own', async () => {
    book = () => {
      booking = makeAdminBooking({ id: uuid(503), roomNumber: '301' });
      visit = { ...visit, bookingId: booking.id };
      return lost();
    };
    open();
    await fill();
    await press('จองให้เลย');
    expect(goTo).not.toHaveBeenCalled();
    expect(onConflict).toHaveBeenCalledWith(expect.stringContaining('ห้อง 301'));
  });

  it('without an answer does not take an older booking for the new one', async () => {
    book = lost;
    open({ bookingId: uuid(400) });
    await fill();
    await press('จองให้เลย');
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(goTo).not.toHaveBeenCalled();
  });

  it('says that it cannot tell when it cannot look either', async () => {
    book = () => {
      apiRequest.mockImplementation(lost);
      return lost();
    };
    open();
    await fill();
    await press('จองให้เลย');
    expect(onConflict).toHaveBeenCalledWith(expect.stringContaining('ก่อนทำซ้ำ'));
  });
});
