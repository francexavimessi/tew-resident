import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { readPending, savePending } from '@/lib/pending-request';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { makeOptions } from '@/test/visit-fixtures';

import { ConfirmEmailLink } from './ConfirmEmailLink';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), goTo: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/navigate', () => ({ goTo: mocks.goTo }));

const page = (
  <StrictMode>
    <ConfirmEmailLink moveIn={{ first: '2026-12-24', last: '2027-12-24' }} contact={CONTACT} />
  </StrictMode>
);
let number = 0;
const open = () => {
  number += 1;
  window.history.replaceState(null, '', `/verify#token=secret-${number}`);
  return `secret-${number}`;
};
const confirms = () =>
  mocks.apiRequest.mock.calls.filter(
    ([, path]) => path === '/api/public/verifications/confirm-link',
  );

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.goTo.mockReset().mockReturnValue(new Promise(() => undefined));
  mocks.apiRequest
    .mockReset()
    .mockImplementation((_: string, path: string) =>
      path.endsWith('confirm-link')
        ? Promise.resolve({ outcome: 'BOOKING_CREATED' })
        : Promise.resolve({ bookings: [], visits: [] }),
    );
  window.history.replaceState(null, '', '/verify');
});

describe('ConfirmEmailLink (/verify)', () => {
  it('confirms once, takes the token out of the address, and forgets the waiting step', async () => {
    savePending('booking', {
      verificationId: REQUEST_ID,
      maskedEmail: 'x',
      codeSentAt: 1,
      subject: '301',
    });
    const token = open();
    render(page);
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองแล้ว' })).toBeVisible();
    expect(confirms()).toHaveLength(1);
    expect(confirms()[0]?.[2]).toMatchObject({ body: { token } });
    expect(window.location.hash).toBe('');
    expect(readPending('booking')).toBeNull();
  });

  it('does nothing for a program that only fetches the page', () => {
    expect(renderToString(page)).toContain('กำลังยืนยันอีเมล');
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it('opens the bookings after a lookup', async () => {
    mocks.apiRequest.mockResolvedValue({ outcome: 'EMAIL_VERIFIED' });
    open();
    render(page);
    await vi.waitFor(() => expect(mocks.goTo).toHaveBeenCalledWith('/my/bookings'));
  });

  it.each([
    [410, 'LINK_EXPIRED'],
    [404, 'NOT_FOUND'],
  ])('explains a link that was used or replaced (%s), and leads on', async (status, code) => {
    mocks.apiRequest.mockRejectedValue(new ApiError(status, code, 'x'));
    open();
    render(page);
    expect(await screen.findByRole('heading', { name: 'ลิงก์นี้ใช้ไม่ได้แล้ว' })).toBeVisible();
    expect(screen.getByText(/กดลิงก์นี้ไปแล้ว/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toHaveAttribute(
      'href',
      '/my/bookings',
    );
  });

  it('can be tried again when there was no answer', async () => {
    mocks.apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    open();
    render(page);
    await userEvent.click(await screen.findByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอจองแล้ว' })).toBeVisible();
    expect(confirms()).toHaveLength(2);
  });

  it('says what to do without a token', async () => {
    render(page);
    expect(await screen.findByRole('heading', { name: 'เปิดลิงก์จากอีเมลอีกครั้ง' })).toBeVisible();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it('goes on with another slot here, and forgets only the viewing that waited (AC-54)', async () => {
    const waiting = { verificationId: REQUEST_ID, maskedEmail: 'x', codeSentAt: 1, subject: '' };
    savePending('visit', waiting);
    savePending('booking', waiting);
    const { slots } = makeOptions();
    mocks.apiRequest.mockImplementation((_: string, path: string) =>
      Promise.resolve(
        path.endsWith('confirm-link')
          ? { outcome: 'SLOT_FULL', message: 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น', nextSlots: [slots[0]] }
          : path.endsWith('visit-slots')
            ? { slots }
            : { floors: [], summary: { availableCount: 0, totalCount: 0 }, floorOptions: [] },
      ),
    );
    open();
    render(page);
    expect(await screen.findByText('รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น')).toBeVisible();
    expect(await screen.findByRole('button', { name: /24 ธ\.ค\. 15:00/ })).toBeVisible();
    expect(readPending('visit')).toBeNull();
    expect(readPending('booking')).not.toBeNull();
  });

  it('says that a viewing was booked', async () => {
    mocks.apiRequest.mockResolvedValue({ outcome: 'VISIT_CREATED' });
    open();
    render(page);
    expect(await screen.findByRole('heading', { name: /นัดดูห้อง/ })).toBeVisible();
  });
});
