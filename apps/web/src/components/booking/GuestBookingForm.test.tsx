import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { readDraft, saveDraft } from '@/lib/booking-draft';
import { makePicture } from '@/test/admin-fixtures';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';
import { makeRoom } from '@/test/room-fixtures';

import { GuestBookingForm } from './GuestBookingForm';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), uploadRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: mocks.uploadRequest }));

const requested = {
  verificationId: REQUEST_ID,
  maskedEmail: 'so***@example.com',
  resendAvailableAt: '2026-12-24T03:01:00.000Z',
};
let turnstile: ReturnType<typeof fakeTurnstile>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  turnstile = fakeTurnstile();
  mocks.apiRequest.mockReset();
  mocks.uploadRequest.mockReset().mockResolvedValue(requested);
});
afterEach(() => {
  delete window.turnstile;
});

function setup(props: Partial<ComponentProps<typeof GuestBookingForm>> = {}) {
  const handlers = { onRequested: vi.fn(), onRoomTaken: vi.fn() };
  const view = render(
    <GuestBookingForm
      room={{ number: '301', typeCode: 'air' }}
      requiresSlip={false}
      siteKey={TEST_SITE_KEY}
      moveIn={{ first: '2026-12-24', last: '2027-12-24' }}
      contact={CONTACT}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, ...view };
}
const field = (name: RegExp | string) => screen.getByLabelText<HTMLInputElement>(name);
const consent = () => screen.getByRole('checkbox', { name: /ยินยอม/ });
const submit = () => screen.getByRole('button', { name: 'ส่งคำขอจอง' });

async function fill({ withConsent = true } = {}) {
  const user = userEvent.setup();
  await user.type(field('ชื่อ-นามสกุล'), 'สมหญิง ใจดี');
  await user.type(field('เบอร์โทรศัพท์'), '081-234-5678');
  await user.type(field('อีเมล'), 'Somying@Example.com');
  fireEvent.change(field('วันที่จะเข้าพัก'), { target: { value: '2027-01-05' } });
  if (withConsent) await user.click(consent());
  return user;
}
const sent = () =>
  (mocks.uploadRequest.mock.calls[0] as [string, string, { body: FormData }])[2].body;

describe('GuestBookingForm', () => {
  it('cannot be sent until Turnstile has passed (AC-50)', async () => {
    setup();
    expect(submit()).toBeDisabled();
    await turnstile.pass();
    expect(submit()).toBeEnabled();
  });

  it('sends the form with the token, and waits for the code', async () => {
    const { onRequested } = setup();
    await turnstile.pass('abc');
    const user = await fill();
    await user.click(submit());
    await vi.waitFor(() => expect(onRequested).toHaveBeenCalled());
    expect(Object.fromEntries(sent())).toEqual({
      roomNumber: '301',
      contactName: 'สมหญิง ใจดี',
      contactPhone: expect.stringMatching(/^0812345678$|^\+66812345678$/),
      contactEmail: expect.stringMatching(/^somying@example\.com$/i),
      moveInDate: '2027-01-05',
      consent: 'true',
      turnstileToken: 'abc',
    });
    expect(onRequested).toHaveBeenCalledWith(
      expect.objectContaining({ verificationId: REQUEST_ID, subject: '301' }),
    );
    expect(turnstile.reset).toHaveBeenCalled();
  });

  it('says in Thai what is missing, without using up the token', async () => {
    setup();
    await turnstile.pass();
    await userEvent.click(submit());
    for (const label of ['ชื่อ-นามสกุล', 'เบอร์โทรศัพท์', 'อีเมล', 'วันที่จะเข้าพัก']) {
      expect(field(label)).toHaveAccessibleDescription(/[ก-๙]/);
      expect(field(label)).toBeInvalid();
    }
    expect(field('ชื่อ-นามสกุล')).toHaveFocus();
    expect(mocks.uploadRequest).not.toHaveBeenCalled();
    expect(turnstile.reset).not.toHaveBeenCalled();
  });

  it('needs consent, which is never ticked beforehand, and links to the notice (AC-48)', async () => {
    saveDraft({
      contactName: 'ก',
      contactEmail: '',
      contactPhone: '',
      moveInDate: '',
      hadSlip: false,
    });
    setup();
    expect(consent()).not.toBeChecked();
    expect(screen.getByRole('link', { name: /ประกาศความเป็นส่วนตัว/ })).toHaveAttribute(
      'href',
      '/privacy',
    );
    await turnstile.pass();
    const user = await fill({ withConsent: false });
    await user.click(submit());
    expect(consent()).toHaveAccessibleDescription(/กรุณายินยอม/);
    expect(mocks.uploadRequest).not.toHaveBeenCalled();
  });

  it('offers the days of the server, and explains one outside them', async () => {
    setup();
    const date = field('วันที่จะเข้าพัก');
    expect(date).toHaveAttribute('min', '2026-12-24');
    expect(date).toHaveAttribute('max', '2027-12-24');
    await turnstile.pass();
    const user = await fill();
    fireEvent.change(date, { target: { value: '2026-12-23' } });
    await user.click(submit());
    expect(date).toHaveAccessibleDescription(/วันนี้หรือหลังจากนี้/);
  });

  it('makes a slip optional, and needs it once the dorm does (AC-52)', async () => {
    const { unmount } = setup();
    expect(screen.getByText(/ยังไม่ต้องแนบก็ได้/)).toBeVisible();
    unmount();
    setup({ requiresSlip: true });
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(field(/สลิป/)).toHaveAccessibleDescription(/กรุณาแนบสลิป/);
    expect(mocks.uploadRequest).not.toHaveBeenCalled();
    fireEvent.change(field(/สลิป/), { target: { files: [makePicture('slip.jpg')] } });
    expect(await screen.findByText(/slip\.jpg/)).toBeVisible();
  });

  it('asks for the slip when the dorm switched it on while the form was open', async () => {
    mocks.uploadRequest.mockRejectedValue(
      new ApiError(400, 'DEPOSIT_SLIP_REQUIRED', 'กรุณาแนบสลิปมัดจำก่อนส่งคำขอจอง'),
    );
    setup();
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    await vi.waitFor(() => expect(field(/สลิป/)).toHaveAccessibleDescription(/กรุณาแนบสลิปมัดจำ/));
    expect(screen.queryByText(/ยังไม่ต้องแนบก็ได้/)).not.toBeInTheDocument();
    expect(field('อีเมล')).toHaveValue('Somying@Example.com');
  });

  it('offers other rooms when this one was taken meanwhile', async () => {
    mocks.uploadRequest.mockRejectedValue(
      new ApiError(409, 'ROOM_NOT_AVAILABLE', 'ห้องนี้เพิ่งถูกจอง กรุณาเลือกห้องอื่น'),
    );
    const rooms = [makeRoom({ number: '302' })];
    mocks.apiRequest.mockResolvedValue(rooms);
    const { onRoomTaken } = setup();
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    await vi.waitFor(() => expect(onRoomTaken).toHaveBeenCalledWith(rooms));
    expect(mocks.apiRequest.mock.calls[0]?.[1]).toBe(
      '/api/public/room-suggestions?exclude=301&type=air',
    );
  });

  it('says how long to wait when too many requests were sent', async () => {
    mocks.uploadRequest.mockRejectedValue(
      new ApiError(429, 'RATE_LIMITED', 'ส่งคำขอบ่อยเกินไป', undefined, 5400),
    );
    setup();
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('1 ชั่วโมง 30 นาที');
    expect(submit()).toBeDisabled();
    await turnstile.pass('new');
    expect(submit()).toBeEnabled();
  });

  it('gives the phone and LINE while nobody can check the visitor', async () => {
    mocks.uploadRequest.mockRejectedValue(
      new ApiError(503, 'CAPTCHA_UNAVAILABLE', 'ตรวจสอบไม่ได้ในขณะนี้'),
    );
    setup();
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('ตรวจสอบไม่ได้ในขณะนี้');
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
  });

  it('says to look at the email first when no answer came', async () => {
    mocks.uploadRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    setup();
    await turnstile.pass();
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('อีเมล');
    expect(mocks.uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed through a reload, but neither the consent nor the slip', async () => {
    const first = setup();
    await turnstile.pass();
    await fill();
    fireEvent.change(field(/สลิป/), { target: { files: [makePicture('slip.jpg')] } });
    await screen.findByText(/slip\.jpg/);
    first.unmount();
    setup();
    expect(field('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
    expect(field('วันที่จะเข้าพัก')).toHaveValue('2027-01-05');
    expect(consent()).not.toBeChecked();
    expect(screen.getByText(/เลือกไฟล์สลิปอีกครั้ง/)).toBeVisible();
    expect(JSON.stringify(readDraft())).not.toMatch(/token|consent|slip\.jpg/);
  });
});
