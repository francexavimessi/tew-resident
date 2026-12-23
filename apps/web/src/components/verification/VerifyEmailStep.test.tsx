import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { CONTACT, NOW, REQUEST_ID } from '@/test/booker-fixtures';

import { VerifyEmailStep } from './VerifyEmailStep';

const apiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const PATH = `/api/public/verifications/${REQUEST_ID}`;
const lost = new ApiError(0, 'NETWORK', 'x');
const answers: Record<string, () => Promise<unknown>> = {};
const calls = (path: string) => apiRequest.mock.calls.filter(([, called]) => called === path);

let visibility = 'visible';
function setVisibility(value: 'visible' | 'hidden') {
  visibility = value;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
const wait = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility as DocumentVisibilityState,
  );
  answers[`${PATH}/status`] = () => Promise.resolve({ status: 'PENDING' });
  answers[`${PATH}/confirm`] = () => Promise.resolve({ outcome: 'BOOKING_CREATED' });
  answers[`${PATH}/resend`] = () =>
    Promise.resolve({
      verificationId: REQUEST_ID,
      maskedEmail: 'so***@example.com',
      resendAvailableAt: '2026-12-24T03:01:00.000Z',
    });
  apiRequest.mockReset().mockImplementation((_method: string, path: string) => {
    const answer = answers[path];
    return answer ? answer() : Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(props: Partial<ComponentProps<typeof VerifyEmailStep>> = {}) {
  const handlers = {
    onConfirmed: vi.fn(),
    onConfirmedElsewhere: vi.fn(),
    onResent: vi.fn(),
    onRestart: vi.fn(),
  };
  const view = render(
    <VerifyEmailStep
      purpose="booking"
      request={{
        verificationId: REQUEST_ID,
        maskedEmail: 'so***@example.com',
        codeSentAt: NOW,
        subject: '301',
      }}
      restartLabel="แก้ไขอีเมล"
      contact={CONTACT}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, ...view };
}
const field = () => screen.getByRole('textbox', { name: /รหัส/ });
async function enter(code = '123456') {
  fireEvent.input(field(), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
  await wait(0);
}

describe('VerifyEmailStep', () => {
  it('says where the code went, and what to do without it', () => {
    const { container } = setup();
    expect(screen.getByRole('heading')).toHaveFocus();
    expect(container).toHaveTextContent('so***@example.com');
    expect(container).toHaveTextContent('15 นาที');
    expect(container).toHaveTextContent('สแปม');
    expect(container).toHaveTextContent('LINE');
  });

  it('confirms with the code', async () => {
    const { onConfirmed } = setup();
    await enter();
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      `${PATH}/confirm`,
      expect.objectContaining({ body: { code: '123456' } }),
    );
    expect(onConfirmed).toHaveBeenCalledWith({ outcome: 'BOOKING_CREATED' });
  });

  it('says how many tries are left, and empties the field for the next one', async () => {
    answers[`${PATH}/confirm`] = () =>
      Promise.reject(new ApiError(400, 'CODE_INVALID', 'รหัสไม่ถูกต้อง ใส่ได้อีก 4 ครั้ง'));
    setup();
    await enter();
    expect(field()).toHaveAccessibleDescription(/อีก 4 ครั้ง/);
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue('');
  });

  it('asks for a new code after too many wrong ones', async () => {
    answers[`${PATH}/confirm`] = () =>
      Promise.reject(new ApiError(400, 'CODE_LOCKED', 'ใส่รหัสผิดครบ 5 ครั้ง กรุณาขอรหัสใหม่'));
    setup();
    await enter();
    expect(field()).toHaveAccessibleDescription(/ขอรหัสใหม่/);
  });

  it('reads the state before it calls a used code expired: the link was pressed', async () => {
    answers[`${PATH}/confirm`] = () =>
      Promise.reject(new ApiError(400, 'CODE_EXPIRED', 'รหัสหมดอายุ'));
    answers[`${PATH}/status`] = () =>
      Promise.resolve({ status: 'VERIFIED', outcome: 'BOOKING_CREATED' });
    const { onConfirmedElsewhere } = setup();
    await enter();
    expect(onConfirmedElsewhere).toHaveBeenCalledWith('BOOKING_CREATED');
  });

  it('reads the state when no answer came, and never sends the code again by itself', async () => {
    answers[`${PATH}/confirm`] = () => Promise.reject(lost);
    setup();
    await enter();
    expect(calls(`${PATH}/confirm`)).toHaveLength(1);
    expect(calls(`${PATH}/status`)).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('ยังไม่ได้ยืนยัน');
  });

  it('starts over when the request is gone', async () => {
    answers[`${PATH}/confirm`] = () => Promise.reject(new ApiError(404, 'NOT_FOUND', 'x'));
    const { onRestart } = setup();
    await enter();
    fireEvent.click(screen.getByRole('button', { name: 'เริ่มใหม่' }));
    expect(onRestart).toHaveBeenCalled();
  });

  it('finds out that the link was pressed elsewhere, without hammering', async () => {
    const { onConfirmedElsewhere } = setup();
    await wait(60);
    const asked = calls(`${PATH}/status`).length;
    expect(asked).toBeGreaterThanOrEqual(6);
    expect(asked).toBeLessThanOrEqual(12);
    answers[`${PATH}/status`] = () =>
      Promise.resolve({ status: 'VERIFIED', outcome: 'ROOM_NOT_AVAILABLE' });
    await wait(10);
    expect(onConfirmedElsewhere).toHaveBeenCalledTimes(1);
    expect(onConfirmedElsewhere).toHaveBeenCalledWith('ROOM_NOT_AVAILABLE');
    const after = calls(`${PATH}/status`).length;
    await wait(60);
    expect(calls(`${PATH}/status`)).toHaveLength(after);
  });

  it('asks nothing while the page is hidden, and at once when it is back', async () => {
    setup();
    setVisibility('hidden');
    await wait(120);
    expect(calls(`${PATH}/status`)).toHaveLength(0);
    setVisibility('visible');
    await wait(1);
    expect(calls(`${PATH}/status`)).toHaveLength(1);
  });

  it('asks less often as time goes by, and stops after an hour', async () => {
    setup();
    await wait(600);
    const before = calls(`${PATH}/status`).length;
    await wait(60);
    expect(calls(`${PATH}/status`).length - before).toBeLessThanOrEqual(5);
    await wait(3600);
    const stopped = calls(`${PATH}/status`).length;
    await wait(600);
    expect(calls(`${PATH}/status`)).toHaveLength(stopped);
  });

  it('never asks about a lookup, whose state says nothing (R16)', async () => {
    setup({ purpose: 'lookup' });
    await wait(300);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.getByText(/ถ้ามีรายการ เราส่งรหัสไปที่อีเมลแล้ว/)).toBeVisible();
  });

  it('sends a new code after 60 seconds, and says that the old one is dead', async () => {
    const { onResent, container } = setup();
    await wait(61);
    fireEvent.click(screen.getByRole('button', { name: 'ขอรหัสใหม่' }));
    await wait(0);
    expect(calls(`${PATH}/resend`)).toHaveLength(1);
    expect(onResent).toHaveBeenCalledWith(expect.objectContaining({ verificationId: REQUEST_ID }));
    expect(container).toHaveTextContent('ส่งรหัสใหม่แล้ว');
    expect(container).toHaveTextContent('รหัสเดิมใช้ไม่ได้');
  });

  it('says how long to wait when asked too often', async () => {
    answers[`${PATH}/resend`] = () =>
      Promise.reject(new ApiError(429, 'RATE_LIMITED', 'ขอรหัสบ่อยเกินไป', undefined, 7200));
    setup();
    await wait(61);
    fireEvent.click(screen.getByRole('button', { name: 'ขอรหัสใหม่' }));
    await wait(0);
    expect(screen.getByRole('alert')).toHaveTextContent('2 ชั่วโมง');
    expect(screen.getByRole('button', { name: 'ขอรหัสใหม่' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});
