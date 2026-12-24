import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOW } from '@/test/booker-fixtures';

import { ResendButton } from './ResendButton';

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const button = () => screen.getByRole('button', { name: 'ขอรหัสใหม่' });
const wait = (seconds: number) => act(() => void vi.advanceTimersByTime(seconds * 1000));

describe('ResendButton', () => {
  it('cannot be used for 60 seconds, and counts them', () => {
    const onResend = vi.fn();
    render(<ResendButton availableAt={NOW + 60_000} onResend={onResend} isBusy={false} />);
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveAccessibleDescription('ขอใหม่ได้ในอีก 1 นาที');
    fireEvent.click(button());
    wait(15);
    expect(button()).toHaveAccessibleDescription('ขอใหม่ได้ในอีก 45 วินาที');
    wait(44);
    fireEvent.click(button());
    expect(onResend).not.toHaveBeenCalled();
    wait(1);
    expect(button()).not.toHaveAttribute('aria-disabled');
    fireEvent.click(button());
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it('counts a new wait from now, not from when it last looked at the clock', () => {
    const page = (availableAt: number) => (
      <ResendButton availableAt={availableAt} onResend={vi.fn()} isBusy={false} />
    );
    const { rerender } = render(page(NOW));
    vi.setSystemTime(NOW + 20_000);
    rerender(page(NOW + 20_000 + 45_000));
    expect(button()).toHaveAccessibleDescription('ขอใหม่ได้ในอีก 45 วินาที');
  });

  it('counts the time the phone slept', () => {
    render(<ResendButton availableAt={NOW + 60_000} onResend={vi.fn()} isBusy={false} />);
    vi.setSystemTime(NOW + 90_000);
    wait(1);
    expect(button()).not.toHaveAttribute('aria-disabled');
  });

  it('cannot be pressed twice', () => {
    const onResend = vi.fn();
    render(<ResendButton availableAt={NOW} onResend={onResend} isBusy />);
    fireEvent.click(screen.getByRole('button'));
    expect(onResend).not.toHaveBeenCalled();
  });
});
