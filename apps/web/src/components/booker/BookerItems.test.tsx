import type { BookerBooking, BookerVisit } from '@tew-resident/shared/schemas/booker';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePicture } from '@/test/admin-fixtures';
import {
  BOOKING_ID,
  CONTACT,
  makeBooking,
  makePayment,
  makeVisit,
  NOW,
  VISIT_ID,
} from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';

import { BookerItems } from './BookerItems';

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  uploadRequest: vi.fn(),
  goTo: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: mocks.uploadRequest }));
vi.mock('@/lib/navigate', () => ({ goTo: mocks.goTo }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

beforeEach(() => {
  fakeTurnstile();
  mocks.apiRequest.mockReset();
  mocks.uploadRequest.mockReset();
  mocks.refresh.mockReset();
  mocks.goTo.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  delete window.turnstile;
});

function setup(
  bookings: BookerBooking[],
  visits: BookerVisit[] = [],
  props: Partial<ComponentProps<typeof BookerItems>> = {},
) {
  return render(
    <BookerItems
      session={{ maskedEmail: 'so***@example.com', scope: 'EMAIL' }}
      items={{ bookings, visits }}
      serverNow={NOW}
      payment={makePayment()}
      siteKey={TEST_SITE_KEY}
      contact={CONTACT}
      {...props}
    />,
  );
}

describe('BookerItems (/my/bookings)', () => {
  it('shows a booking that waits: room, date, hold, slip, account and masked contact', () => {
    const { container } = setup([makeBooking()]);
    expect(screen.getByRole('heading', { name: /ห้อง 301/ })).toBeVisible();
    expect(container).toHaveTextContent('รออนุมัติ');
    expect(container).toHaveTextContent('5 ม.ค. 2570');
    expect(container).toHaveTextContent('23 ชั่วโมง');
    expect(container).toHaveTextContent('08x-xxx-5678');
    expect(screen.getByLabelText(/สลิป/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'คัดลอกเลขบัญชี' })).toBeVisible();
  });

  it.each([
    ['APPROVED', 'อนุมัติแล้ว'],
    ['REJECTED', 'ปฏิเสธ'],
    ['CANCELLED', 'ยกเลิก'],
    ['EXPIRED', 'หมดเวลา'],
    ['CHECKED_IN', 'เข้าอยู่แล้ว'],
  ] as const)('has no button to change a booking that is %s', (status, word) => {
    const { container } = setup([
      makeBooking({
        status,
        holdExpiresAt: null,
        reason: status === 'REJECTED' ? 'ห้องปิดซ่อม' : null,
      }),
    ]);
    expect(container).toHaveTextContent(word);
    if (status === 'REJECTED') expect(container).toHaveTextContent('ห้องปิดซ่อม');
    expect(screen.queryByRole('button', { name: /ยกเลิกการจอง/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/แนบสลิป/)).not.toBeInTheDocument();
  });

  it.each([
    ['PENDING', false],
    ['APPROVED', false],
    ['CHECKED_IN', false],
    ['REJECTED', true],
    ['CANCELLED', true],
    ['EXPIRED', true],
  ] as const)('leads from a booking that is %s to the free rooms: %s', (status, isLed) => {
    setup([makeBooking({ status })]);
    const link = within(screen.getByRole('article')).queryByRole('link', { name: 'ดูห้องว่าง' });
    if (isLed) expect(link).toHaveAttribute('href', '/rooms?available=1');
    else expect(link).not.toBeInTheDocument();
  });

  it('explains what cancelling does, and asks first', async () => {
    const user = userEvent.setup();
    setup([makeBooking()]);
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการจองห้อง 301' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/1 ชั่วโมง/)).toBeVisible();
    expect(dialog.getByText(/คนอื่นจองได้ทันที/)).toBeVisible();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    mocks.apiRequest.mockResolvedValue(makeBooking({ status: 'CANCELLED', holdExpiresAt: null }));
    await user.click(dialog.getByRole('button', { name: 'ยืนยันการยกเลิก' }));
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      'POST',
      `/api/booker/bookings/${BOOKING_ID}/cancel`,
      expect.anything(),
    );
    expect(await screen.findByText('ยกเลิกการจองห้อง 301 แล้ว')).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('can be left without cancelling', async () => {
    const user = userEvent.setup();
    setup([makeBooking()]);
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการจองห้อง 301' }));
    await user.click(screen.getByRole('button', { name: 'ไม่ยกเลิก' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it('reads the page again when the session ended meanwhile: never a login link', async () => {
    const user = userEvent.setup();
    setup([makeBooking()]);
    mocks.apiRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการจองห้อง 301' }));
    await user.click(screen.getByRole('button', { name: 'ยืนยันการยกเลิก' }));
    await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows and cancels a viewing', async () => {
    const user = userEvent.setup();
    const { container } = setup([], [makeVisit()]);
    expect(container).toHaveTextContent('26 ธ.ค. 2569 10:00');
    expect(container).toHaveTextContent('301, 302');
    await user.click(screen.getByRole('button', { name: /ยกเลิกนัด/ }));
    mocks.apiRequest.mockResolvedValue(makeVisit({ status: 'CANCELLED' }));
    await user.click(screen.getByRole('button', { name: 'ยืนยันการยกเลิก' }));
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      'POST',
      `/api/booker/visits/${VISIT_ID}/cancel`,
      expect.anything(),
    );
  });

  it('cannot cancel a viewing that has begun', () => {
    setup([], [makeVisit({ status: 'CONFIRMED', startsAt: '2026-12-24T02:59:00.000Z' })]);
    expect(screen.queryByRole('button', { name: /ยกเลิกนัด/ })).not.toBeInTheDocument();
  });

  it('says that there is nothing, and hides the account', () => {
    setup([]);
    expect(screen.getByText(/ยังไม่มีรายการ/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'คัดลอกเลขบัญชี' })).not.toBeInTheDocument();
  });

  it('with a manage link, says that it is one item, and how to see all', async () => {
    setup([makeBooking()], [], { session: { maskedEmail: 'so***@example.com', scope: 'ITEM' } });
    expect(screen.getByText(/เฉพาะรายการนี้/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /ดูรายการทั้งหมด/ }));
    expect(screen.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
  });

  it('can be left on a shared device', async () => {
    mocks.apiRequest.mockResolvedValue(null);
    setup([makeBooking()]);
    await userEvent.click(screen.getByRole('button', { name: 'ออกจากระบบผู้จอง' }));
    expect(mocks.apiRequest).toHaveBeenCalledWith('POST', '/api/booker/logout', expect.anything());
    expect(mocks.goTo).toHaveBeenCalledWith('/my/bookings');
  });

  it('is read again when somebody comes back to it', () => {
    setup([makeBooking()]);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(mocks.refresh).toHaveBeenCalled();
  });

  describe('with a slip that is chosen but not sent', () => {
    const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));
    beforeEach(async () => {
      setup([makeBooking(), makeBooking({ id: VISIT_ID, roomNumber: '302' })]);
      await userEvent.upload(screen.getAllByLabelText(/สลิป/)[0]!, makePicture('slip.jpg'));
      await screen.findByText(/slip\.jpg/);
    });

    it('is not read again: a refresh that fails would take the file', async () => {
      comeBack();
      expect(mocks.refresh).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'เอาออก' }));
      comeBack();
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });

    it('waits until it is sent, also when the file is taken out meanwhile', async () => {
      let answer = () => {};
      mocks.uploadRequest.mockReturnValue(
        new Promise((resolve) => {
          answer = () => resolve(makeBooking({ depositSlipUrl: `/api/files/${BOOKING_ID}` }));
        }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'ส่งสลิป' }));
      comeBack();
      await userEvent.click(screen.getByRole('button', { name: 'เอาออก' }));
      comeBack();
      expect(mocks.refresh).not.toHaveBeenCalled();
      await act(async () => {
        answer();
        await Promise.resolve();
      });
      // The new slip is shown, and coming back works as before.
      await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
      comeBack();
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
  });
});
