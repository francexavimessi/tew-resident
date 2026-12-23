import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makePicture } from '@/test/admin-fixtures';
import { BOOKING_ID, makeBooking } from '@/test/booker-fixtures';

import { SlipUploader } from './SlipUploader';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn(), uploadRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));
vi.mock('@/lib/api/upload', () => ({ uploadRequest: mocks.uploadRequest }));

const SLIP = `/api/files/${BOOKING_ID}`;
const withSlip = makeBooking({ depositSlipUrl: SLIP });
const bytes = (text: string) => [...new TextEncoder().encode(text)];
const input = () => screen.getByLabelText<HTMLInputElement>(/สลิป/);
const send = () => screen.getByRole('button', { name: 'ส่งสลิป' });
/** Without the filter of `accept`, which people get around. */
const choose = (file: File) => fireEvent.change(input(), { target: { files: [file] } });

beforeEach(() => {
  mocks.apiRequest.mockReset();
  mocks.uploadRequest.mockReset().mockResolvedValue(withSlip);
});

describe('SlipUploader', () => {
  it('sends a picture or a PDF as `file`, and nothing else', async () => {
    const onDone = vi.fn();
    render(<SlipUploader booking={makeBooking()} onDone={onDone} onSessionEnded={vi.fn()} />);
    expect(input()).toHaveAttribute('accept', expect.stringContaining('application/pdf'));
    choose(makePicture('slip.pdf', bytes('%PDF-1.7 abc')));
    expect(await screen.findByText(/slip\.pdf/)).toBeVisible();
    await userEvent.click(send());
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith(withSlip));
    const [method, path, { body }] = mocks.uploadRequest.mock.calls[0] as [
      string,
      string,
      { body: FormData },
    ];
    expect([method, path]).toEqual(['POST', `/api/booker/bookings/${BOOKING_ID}/deposit-slip`]);
    expect([...body.keys()]).toEqual(['file']);
  });

  it('refuses another type in Thai, before it is sent', async () => {
    render(<SlipUploader booking={makeBooking()} onDone={vi.fn()} onSessionEnded={vi.fn()} />);
    choose(makePicture('slip.gif', bytes('GIF89a.........')));
    expect(await screen.findByText(/ใช้ได้เฉพาะรูป JPG, PNG, WebP หรือไฟล์ PDF/)).toBeVisible();
    expect(input()).toBeInvalid();
    expect(screen.queryByRole('button', { name: 'ส่งสลิป' })).not.toBeInTheDocument();
    expect(mocks.uploadRequest).not.toHaveBeenCalled();
  });

  it('shows the slip it has, and says that a new one takes its place', () => {
    render(<SlipUploader booking={withSlip} onDone={vi.fn()} onSessionEnded={vi.fn()} />);
    expect(screen.getByRole('link', { name: /ดูสลิปที่แนบไว้/ })).toHaveAttribute('href', SLIP);
    expect(screen.getByText(/แทนใบเดิม/)).toBeVisible();
  });

  it('reads the booking again when no answer came: the slip may be there', async () => {
    mocks.uploadRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'x'));
    mocks.apiRequest.mockResolvedValue({ bookings: [withSlip], visits: [] });
    const onDone = vi.fn();
    render(<SlipUploader booking={makeBooking()} onDone={onDone} onSessionEnded={vi.fn()} />);
    choose(makePicture('slip.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: 'ส่งสลิป' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith(withSlip));
    expect(mocks.uploadRequest).toHaveBeenCalledTimes(1);
  });

  it('keeps the chosen file after a refusal, and says why', async () => {
    mocks.uploadRequest.mockRejectedValue(
      new ApiError(429, 'RATE_LIMITED', 'ส่งสลิปครบจำนวนแล้ว', undefined, 7200),
    );
    render(<SlipUploader booking={makeBooking()} onDone={vi.fn()} onSessionEnded={vi.fn()} />);
    choose(makePicture('slip.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: 'ส่งสลิป' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('2 ชั่วโมง');
    expect(screen.getByText(/slip\.jpg/)).toBeVisible();
  });

  it('never sends a booker to the login page', async () => {
    mocks.uploadRequest.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    const onSessionEnded = vi.fn();
    render(
      <SlipUploader booking={makeBooking()} onDone={vi.fn()} onSessionEnded={onSessionEnded} />,
    );
    choose(makePicture('slip.jpg'));
    await userEvent.click(await screen.findByRole('button', { name: 'ส่งสลิป' }));
    await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: /เข้าสู่ระบบ/ })).not.toBeInTheDocument();
  });
});
