import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOOKER,
  makeAdminBooking,
  makeAdminBookingItem,
  makePage,
} from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { refresh } from '@/test/fake-navigation';

import { BookingTable } from './BookingTable';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn<(m: string) => Promise<unknown>>() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const list = makePage([
  makeAdminBookingItem({ hasDepositSlip: true }),
  makeAdminBookingItem({
    id: uuid(502),
    roomNumber: '302',
    status: 'APPROVED',
    holdExpiresAt: null,
  }),
]);
const row = (room: string) => screen.getByRole('button', { name: new RegExp(`^ห้อง ${room}`) });

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/bookings?status=PENDING');
  refresh.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeAdminBooking());
});

describe('BookingTable', () => {
  it('lists the bookings with their status in words', () => {
    render(<BookingTable list={list} status={undefined} />);
    const [first, second] = within(screen.getByRole('list', { name: 'การจอง' })).getAllByRole(
      'listitem',
    );
    expect(first).toHaveTextContent(BOOKER.name);
    expect(first).toHaveTextContent('รออนุมัติ');
    expect(first).toHaveTextContent('มีสลิป');
    expect(second).toHaveTextContent('อนุมัติแล้ว');
    expect(second).not.toHaveTextContent('มีสลิป');
  });

  it('has a link for every status, and marks the one that is shown', () => {
    render(<BookingTable list={list} status="PENDING" />);
    const tabs = screen.getByRole('navigation', { name: 'สถานะการจอง' });
    expect(within(tabs).getAllByRole('link')).toHaveLength(7);
    expect(within(tabs).getByRole('link', { current: 'page' })).toHaveTextContent('รออนุมัติ');
    expect(within(tabs).getByRole('link', { name: 'อนุมัติแล้ว' })).toHaveAttribute(
      'href',
      '/admin/bookings?status=APPROVED',
    );
  });

  it('keeps the open booking and the status in the address', async () => {
    render(<BookingTable list={list} status="PENDING" />);
    await userEvent.click(row('301'));
    expect(window.location.search).toBe(`?status=PENDING&id=${uuid(501)}`);
    expect(await screen.findByRole('heading', { name: 'การจองห้อง 301' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(window.location.search).toBe('?status=PENDING');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('301')).toHaveFocus();
  });

  it('opens the booking of a link, such as from the bell', async () => {
    window.history.replaceState(null, '', `/admin/bookings?id=${uuid(501)}`);
    render(<BookingTable list={makePage([])} status={undefined} />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith(
      'GET',
      `/api/admin/bookings/${uuid(501)}`,
      expect.anything(),
    );
  });

  it.each(['../blocklist', 'x', `${uuid(501)}/approve`])('asks nothing for the id %s', (id) => {
    window.history.replaceState(null, '', `/admin/bookings?id=${encodeURIComponent(id)}`);
    render(<BookingTable list={list} status={undefined} />);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('after an approval closes, says so and reads the list again', async () => {
    render(<BookingTable list={list} status="PENDING" />);
    await userEvent.click(row('301'));
    await userEvent.click(await screen.findByRole('button', { name: 'อนุมัติ' }));
    apiRequest.mockResolvedValue(makeAdminBooking({ status: 'APPROVED' }));
    await userEvent.click(screen.getByRole('button', { name: 'ยืนยันอนุมัติ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(/อนุมัติการจองห้อง 301 แล้ว/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    expect(window.location.search).toBe('?status=PENDING');
  });

  it('says that there is nothing, and leads back from a page that is empty now', () => {
    const { rerender } = render(<BookingTable list={makePage([])} status="PENDING" />);
    expect(screen.getByText('ไม่มีการจองที่รออนุมัติ')).toBeInTheDocument();
    rerender(<BookingTable list={{ ...makePage([], 20), page: 2 }} status="PENDING" />);
    expect(screen.getByRole('link', { name: 'ไปหน้าแรก' })).toHaveAttribute(
      'href',
      '/admin/bookings?status=PENDING',
    );
  });
});
