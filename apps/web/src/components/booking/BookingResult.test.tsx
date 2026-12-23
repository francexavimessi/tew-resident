import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { readDraft, saveDraft } from '@/lib/booking-draft';
import { EMPTY_VISIT_DRAFT, readVisitDraft, saveVisitDraft } from '@/lib/visit-draft';
import { BOOKING_ID, CONTACT, makeBooking } from '@/test/booker-fixtures';
import { makeFloor, makeRoom } from '@/test/room-fixtures';
import { makeOptions } from '@/test/visit-fixtures';

import { BookingResult } from './BookingResult';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), uploadRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: mocks.uploadRequest }));

const draft = {
  contactName: 'สมหญิง ใจดี',
  contactPhone: '0812345678',
  contactEmail: 'a@example.com',
  moveInDate: '2027-01-05',
  hadSlip: false,
};

function setup(
  confirmation: Confirmation,
  props: Partial<ComponentProps<typeof BookingResult>> = {},
) {
  return render(
    <BookingResult
      confirmation={confirmation}
      room={{ number: '301', typeCode: 'air' }}
      requiresSlip={false}
      moveIn={{ first: '2026-12-24', last: '2027-12-24' }}
      contact={CONTACT}
      {...props}
    />,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mocks.apiRequest.mockReset().mockResolvedValue({ bookings: [makeBooking()], visits: [] });
  mocks.uploadRequest.mockReset();
  saveDraft(draft);
});

describe('BookingResult', () => {
  it('says that it was sent, what happens next, by when, and where to find it', async () => {
    const { container } = setup({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID });
    expect(screen.getByRole('heading', { name: 'ส่งคำขอจองห้อง 301 แล้ว' })).toHaveFocus();
    expect(container).toHaveTextContent('แจ้งผลทางอีเมล');
    expect(await screen.findByText(/25 ธ.ค. 2569 09:00 น./)).toBeVisible();
    expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toHaveAttribute(
      'href',
      '/my/bookings',
    );
    expect(readDraft()).toBeNull();
  });

  it('is as clear when the times cannot be loaded', () => {
    mocks.apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    setup({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID });
    expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    [
      { outcome: 'ACTIVE_BOOKING_EXISTS', message: 'อีเมลนี้มีการจองที่ยังดำเนินการอยู่ 1 รายการ' },
      /1 รายการ/,
    ],
    [{ outcome: 'BOOKING_COOLDOWN', message: 'เพิ่งยกเลิกการจอง', retryAfter: 1800 }, /30 นาที/],
  ] as const)('explains $outcome and leads to the bookings', (confirmation, text) => {
    const { container } = setup(confirmation);
    expect(container).toHaveTextContent(text);
    expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toBeVisible();
  });

  it('only gives the contacts of the dorm to a blocked contact, with no reason (AC-53)', () => {
    const { container } = setup({ outcome: 'CONTACT_BLOCKED', message: 'กรุณาติดต่อหอพัก' });
    expect(container).toHaveTextContent('กรุณาติดต่อหอพัก');
    expect(container).not.toHaveTextContent(/บล็อก|ถูกระงับ/);
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'ดูการจองของฉัน' })).not.toBeInTheDocument();
  });

  it('books another room without a new code when this one was taken (AC-10)', async () => {
    setup({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น',
      alternatives: [makeRoom({ number: '302' }), makeRoom({ number: '303' })],
    });
    expect(screen.getByRole('heading', { name: /ห้องนี้เพิ่งถูกจอง/ })).toHaveFocus();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /จองห้อง 303/ }));
    expect(screen.getByLabelText('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
    expect(screen.queryByLabelText('อีเมล')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /ยินยอม/ })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    mocks.uploadRequest.mockResolvedValue({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID });
    await user.click(screen.getByRole('button', { name: 'จองห้อง 303' }));
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองห้อง 303 แล้ว' })).toBeVisible();
    const [method, path, { body }] = mocks.uploadRequest.mock.calls[0] as [
      string,
      string,
      { body: FormData },
    ];
    expect([method, path]).toEqual(['POST', '/api/booker/bookings']);
    expect(Object.fromEntries(body)).toMatchObject({ roomNumber: '303', consent: 'true' });
    expect(body.has('turnstileToken')).toBe(false);
  });

  it('shows the next rooms when that one is gone too', async () => {
    setup({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'x',
      alternatives: [makeRoom({ number: '302' })],
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /จองห้อง 302/ }));
    await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    mocks.uploadRequest.mockResolvedValue({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'ห้องนี้เพิ่งถูกจอง',
      alternatives: [makeRoom({ number: '401' })],
    });
    await user.click(screen.getByRole('button', { name: 'จองห้อง 302' }));
    expect(await screen.findByRole('button', { name: /จองห้อง 401/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /จองห้อง 302/ })).not.toBeInTheDocument();
  });

  it('says so when no room is free', () => {
    setup({ outcome: 'ROOM_NOT_AVAILABLE', message: 'x', alternatives: [] });
    expect(screen.getByText(/ตอนนี้ไม่มีห้องว่าง/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
  });

  it('fits a booking and a viewing when only the link is known (/verify)', async () => {
    mocks.apiRequest.mockImplementation((_: string, path: string) =>
      Promise.resolve(
        path.endsWith('visit-slots')
          ? { slots: makeOptions().slots }
          : {
              floors: [makeFloor(3, [makeRoom({ number: '305' })])],
              summary: { availableCount: 1, totalCount: 1 },
              floorOptions: [],
            },
      ),
    );
    const refusal: Confirmation = {
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'x',
      alternatives: [makeRoom({ number: '302' })],
    };
    const { container, unmount } = setup(refusal, { room: null, visitsEnabled: true });
    expect(screen.getByRole('heading', { name: 'ห้องที่เลือกไม่ว่างแล้ว' })).toHaveFocus();
    expect(container).not.toHaveTextContent('ห้องนี้เพิ่งถูกจอง');
    expect(screen.getByRole('button', { name: /จองห้อง 302/ })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'นัดดูห้องอื่น' }));
    expect(await screen.findByRole('checkbox', { name: /^305/ })).toBeVisible();
    unmount();
    setup(refusal, { room: null, visitsEnabled: false });
    expect(screen.queryByRole('button', { name: 'นัดดูห้องอื่น' })).not.toBeInTheDocument();
  });

  it('keeps nothing of a viewing that is refused for good (/verify)', async () => {
    saveVisitDraft({
      ...EMPTY_VISIT_DRAFT,
      contactName: 'สมหญิง ใจดี',
      contactPhone: '0812345678',
      roomNumbers: ['305'],
      slotStartsAt: makeOptions().slots[0]!.startsAt,
    });
    mocks.apiRequest.mockImplementation((_: string, path: string) => {
      if (path === '/api/booker/visits') return Promise.resolve({ outcome: 'CONTACT_BLOCKED' });
      return Promise.resolve(
        path.endsWith('visit-slots')
          ? { slots: makeOptions().slots }
          : {
              floors: [makeFloor(3, [makeRoom({ number: '305' })])],
              summary: { availableCount: 1, totalCount: 1 },
              floorOptions: [],
            },
      );
    });
    const user = userEvent.setup();
    const { container } = setup(
      { outcome: 'ROOM_NOT_AVAILABLE', message: 'x' },
      { room: null, visitsEnabled: true },
    );
    expect(container).toHaveTextContent('คำขอของคุณจึงยังไม่ถึงหอพัก');
    await user.click(screen.getByRole('button', { name: 'นัดดูห้องอื่น' }));
    await user.click(await screen.findByRole('checkbox', { name: /ยินยอม/ }));
    await user.click(screen.getByRole('button', { name: 'นัดดูห้อง' }));
    expect(await screen.findByRole('heading', { name: 'กรุณาติดต่อหอพัก' })).toBeVisible();
    expect(readVisitDraft()).toBeNull();
  });

  it('asks only for the slip when it has become necessary (AC-52)', async () => {
    setup({ outcome: 'DEPOSIT_SLIP_REQUIRED', message: 'กรุณาแนบสลิปมัดจำก่อนส่งคำขอจอง' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    await user.click(screen.getByRole('button', { name: 'จองห้อง 301' }));
    expect(screen.getByLabelText(/สลิป/)).toBeInvalid();
    expect(mocks.uploadRequest).not.toHaveBeenCalled();
  });

  it('checks the bookings when no answer came, so nobody books twice', async () => {
    setup({ outcome: 'VALIDATION', message: 'วันที่จะเข้าพักต้องเป็นวันนี้หรือหลังจากนี้' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    mocks.uploadRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    fireEvent.submit(screen.getByRole('button', { name: 'จองห้อง 301' }).closest('form')!);
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองห้อง 301 แล้ว' })).toBeVisible();
    expect(mocks.uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('leads back to the whole form, not to a login, once the session has ended', async () => {
    setup({ outcome: 'VALIDATION', message: 'x' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
    mocks.uploadRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    await user.click(screen.getByRole('button', { name: 'จองห้อง 301' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ยืนยันอีเมลอีกครั้ง');
    expect(screen.queryByRole('link', { name: /เข้าสู่ระบบ/ })).not.toBeInTheDocument();
  });
});
