import type { AdminBookingDetail } from '@tew-resident/shared/schemas/admin-bookings';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeAdminBooking, makeBlock, makeStanding } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { BookingDetailSheet } from './BookingDetailSheet';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<(method: string, path: string, options: { body?: object }) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

/** What the API has; a test changes it while the sheet is open. */
let booking: AdminBookingDetail;
let post: (path: string) => Promise<unknown>;
const path = `/api/admin/bookings/${uuid(501)}`;
const posts = () =>
  apiRequest.mock.calls
    .filter(([method]) => method === 'POST')
    .map(([, to, { body }]) => [to, body] as const);

const onDone = vi.fn();
const onChanged = vi.fn();
async function open(overrides: Partial<AdminBookingDetail> = {}) {
  booking = makeAdminBooking(overrides);
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <BookingDetailSheet id={booking.id} onDone={onDone} onChanged={onChanged} />
    </AdminDialog>,
  );
  await screen.findByRole('heading', { name: 'ประวัติผู้ติดต่อ' });
}
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const reason = () => screen.getByRole('textbox', { name: 'เหตุผล' });

beforeEach(() => {
  onDone.mockReset();
  onChanged.mockReset();
  post = (to) => {
    const status = { approve: 'APPROVED', reject: 'REJECTED', cancel: 'CANCELLED' }[
      to.split('/').at(-1) as 'approve'
    ] as AdminBookingDetail['status'];
    booking = { ...booking, status };
    return Promise.resolve(booking);
  };
  apiRequest
    .mockReset()
    .mockImplementation((method, to) => (method === 'POST' ? post(to) : Promise.resolve(booking)));
});

describe('BookingDetailSheet: what it shows', () => {
  it('has the whole contact, the source, the dates and the price', async () => {
    await open();
    const text = dialog();
    for (const part of [BOOKER.name, 'เว็บ', '5 ม.ค. 2570', '4,500 บาท', 'รออนุมัติ']) {
      expect(text).toHaveTextContent(part);
    }
    expect(screen.getByRole('link', { name: BOOKER.phone })).toHaveAttribute(
      'href',
      `tel:${BOOKER.phone}`,
    );
    expect(text).toHaveTextContent('ยังไม่แนบสลิป');
    expect(text).toHaveTextContent('กันห้องถึง');
  });

  it.each([
    ['ADMIN', 'แอดมินสร้างแทน'],
    ['VISIT', 'จากนัดดูห้อง'],
  ] as const)('names the source %s, and who made it', async (source, label) => {
    await open({
      source,
      createdBy: { id: uuid(901), fullName: 'แอดมินทดสอบ' },
      adminNote: 'โทรมาจอง',
    });
    expect(dialog()).toHaveTextContent(`${label} (แอดมินทดสอบ)`);
    expect(dialog()).toHaveTextContent('โทรมาจอง');
  });

  it('asks to phone the customer when the latest email failed (R14)', async () => {
    await open({
      status: 'APPROVED',
      bookerEmail: { type: 'BOOKING_APPROVED', status: 'FAILED', at: '2026-12-24T03:00:00.000Z' },
    });
    expect(screen.getByText('อีเมลส่งไม่สำเร็จ — โทรแจ้งลูกค้า')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('แจ้งอนุมัติ');
  });

  it('does not alarm about an email that was sent or is on its way', async () => {
    await open();
    expect(screen.queryByText(/โทรแจ้งลูกค้า/)).toBeNull();
    expect(dialog()).toHaveTextContent('ส่งแล้ว');
  });

  it('does not pass the last booking email off as the one with the password link', async () => {
    await open({
      status: 'CHECKED_IN',
      tenancyId: uuid(601),
      bookerEmail: { type: 'BOOKING_APPROVED', status: 'SENT', at: '2026-12-24T03:00:00.000Z' },
    });
    expect(dialog()).toHaveTextContent('ไม่รวมอีเมลลิงก์ตั้งรหัสผ่าน');
    expect(screen.getByRole('link', { name: 'ดูสัญญาเช่า' })).toHaveAttribute(
      'href',
      `/admin/residents?id=${uuid(601)}`,
    );
  });

  it('shows text of a visitor as text', async () => {
    await open({ contact: { ...BOOKER, name: '<img src=x onerror=alert(1)>' } });
    expect(dialog()).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(dialog().querySelector('img')).toBeNull();
  });

  it('leads to the viewing it came from', async () => {
    await open({ source: 'VISIT', visitId: uuid(1001) });
    expect(screen.getByRole('link', { name: 'ดูนัดดูห้อง' })).toHaveAttribute(
      'href',
      `/admin/visits?id=${uuid(1001)}`,
    );
  });

  it('says who ended it and why', async () => {
    await open({
      status: 'CANCELLED',
      cancelledBy: 'BOOKER',
      cancelledAt: '2026-12-24T03:00:00.000Z',
    });
    expect(dialog()).toHaveTextContent('ผู้จองยกเลิกเอง');
  });
});

describe('BookingDetailSheet: what can be done', () => {
  it.each([
    ['PENDING', ['อนุมัติ', 'ปฏิเสธ']],
    ['APPROVED', ['เช็กอิน', 'ยกเลิกการจอง']],
    ['REJECTED', []],
    ['CANCELLED', []],
    ['EXPIRED', []],
    ['CHECKED_IN', []],
  ] as const)('%s: only what this status allows', async (status, allowed) => {
    await open({ status });
    for (const name of ['อนุมัติ', 'ปฏิเสธ', 'เช็กอิน', 'ยกเลิกการจอง']) {
      expect(button(name) !== null, name).toBe((allowed as readonly string[]).includes(name));
    }
  });

  it('approves after a question, once', async () => {
    await open();
    await press('อนุมัติ');
    expect(posts()).toEqual([]);
    let answer: (approved: AdminBookingDetail) => void = () => undefined;
    post = () => new Promise((resolve) => (answer = resolve));
    await userEvent.dblClick(screen.getByRole('button', { name: 'ยืนยันอนุมัติ' }));
    // Back would show it as still waiting; closing would hide how it ends.
    await press('กลับ');
    expect(button('ปฏิเสธ')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('group', { name: 'งานยังไม่เสร็จ' })).toBeInTheDocument();
    answer({ ...booking, status: 'APPROVED' });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(posts()).toEqual([[`${path}/approve`, undefined]]);
    expect(onDone).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('อนุมัติการจองห้อง 301 แล้ว'),
    );
  });

  it.each([
    ['PENDING', 'ปฏิเสธ', 'ปฏิเสธการจอง', 'reject'],
    ['APPROVED', 'ยกเลิกการจอง', 'ยืนยันการยกเลิก', 'cancel'],
  ] as const)('%s: %s needs a reason', async (status, name, submit, action) => {
    await open({ status });
    await press(name);
    await press(submit);
    expect(posts()).toEqual([]);
    await userEvent.type(reason(), 'ห้องต้องซ่อม');
    await press(submit);
    expect(posts()).toEqual([[`${path}/${action}`, { reason: 'ห้องต้องซ่อม' }]]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says that somebody else was first, and shows the booking as it is now', async () => {
    await open();
    await press('อนุมัติ');
    booking = { ...booking, status: 'CANCELLED', cancelledBy: 'BOOKER' };
    post = () =>
      Promise.reject(
        new ApiError(409, 'INVALID_TRANSITION', 'การจองนี้ถูกยกเลิกไปแล้ว จึงทำรายการนี้ไม่ได้'),
      );
    await press('ยืนยันอนุมัติ');
    expect(await screen.findByText(/การจองนี้ถูกยกเลิกไปแล้ว/)).toBeInTheDocument();
    expect(await screen.findByText('ผู้จองยกเลิกเอง')).toBeInTheDocument();
    expect(button('อนุมัติ')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    // The list behind is out of date too.
    expect(onChanged).toHaveBeenCalledWith(null);
  });

  it('after no answer and no way to look, shows nothing old to act on', async () => {
    await open();
    await press('อนุมัติ');
    apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้'));
    await press('ยืนยันอนุมัติ');
    expect(await screen.findByRole('button', { name: 'ลองใหม่' })).toBeInTheDocument();
    expect(button('อนุมัติ')).toBeNull();
    expect(posts()).toHaveLength(1);
  });

  it('says when the booking does not exist', async () => {
    apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
    render(
      <AdminDialog isOpen onClose={vi.fn()}>
        <BookingDetailSheet id={uuid(9)} onDone={onDone} onChanged={onChanged} />
      </AdminDialog>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('ไม่พบการจองนี้');
  });

  it('blocks the email, and shows it on the card', async () => {
    await open();
    await press('บล็อกอีเมลนี้');
    await userEvent.type(reason(), 'ก่อกวน');
    post = () => {
      const { id, createdAt } = makeBlock();
      booking = {
        ...booking,
        standing: makeStanding({
          blocks: { email: { id, createdAt, reason: 'ก่อกวน' }, phone: null },
        }),
      };
      return Promise.resolve(makeBlock());
    };
    await press('บล็อก');
    expect(posts()).toEqual([
      ['/api/admin/blocklist', { kind: 'EMAIL', value: BOOKER.email, reason: 'ก่อกวน' }],
    ]);
    expect(await screen.findByRole('button', { name: 'ปลดบล็อกอีเมลนี้' })).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(`บล็อกอีเมล ${BOOKER.email} แล้ว`);
  });
});

describe('BookingDetailSheet: check-in', () => {
  async function checkIn(account: string) {
    await open({ status: 'APPROVED' });
    await press('เช็กอิน');
    await userEvent.type(screen.getByRole('textbox', { name: /น้ำ/ }), '1');
    await userEvent.type(screen.getByRole('textbox', { name: /ไฟ/ }), '2');
    post = () => {
      booking = { ...booking, status: 'CHECKED_IN', tenancyId: uuid(601) };
      return Promise.resolve({ tenancyId: uuid(601), userId: uuid(701), account });
    };
    await press('เช็กอิน');
  }

  it('is over when the account is new', async () => {
    await checkIn('CREATED');
    expect(onDone).toHaveBeenCalledWith(expect.stringContaining('เช็กอินห้อง 301 แล้ว'));
  });

  it.each([
    ['EXISTING', 'มีบัญชีอยู่ก่อนแล้ว'],
    ['REOPENED', 'เคยถูกปิด'],
  ])('warns when the account is %s, and does not close by itself', async (account, text) => {
    await checkIn(account);
    await waitFor(() => expect(screen.getByRole('heading')).toHaveTextContent('ตรวจอีเมล'));
    expect(dialog()).toHaveTextContent(text);
    expect(dialog()).toHaveTextContent(BOOKER.email);
    expect(onDone).not.toHaveBeenCalled();
    // Also on the page, in case the dialog was closed meanwhile.
    expect(onChanged).toHaveBeenCalledWith(expect.stringContaining('ตรวจอีเมล'));
    await press('ตรวจแล้ว');
    expect(await screen.findByRole('link', { name: 'ดูสัญญาเช่า' })).toBeInTheDocument();
  });
});
