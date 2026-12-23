import { act, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOW } from '@/test/booker-fixtures';

import { HoldCountdown } from './HoldCountdown';

const HOUR = 3_600_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const at = (time: number) => new Date(time).toISOString();
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('HoldCountdown', () => {
  it('counts by the clock of the server, not of the phone', () => {
    vi.setSystemTime(NOW + 5 * HOUR);
    const { container } = render(
      <HoldCountdown expiresAt={at(NOW + 90 * 60_000)} serverNow={NOW} onExpired={vi.fn()} />,
    );
    expect(container).toHaveTextContent('เหลือเวลาอีก 1 ชั่วโมง 30 นาที');
    wait(31 * 60_000);
    expect(container).toHaveTextContent('เหลือเวลาอีก 59 นาที 0 วินาที');
  });

  it('gives the time in Bangkok, also in the HTML of the server', () => {
    const html = renderToString(
      <HoldCountdown expiresAt="2026-12-25T02:00:00Z" serverNow={NOW} onExpired={vi.fn()} />,
    );
    expect(html).toContain('25 ธ.ค. 2569 09:00 น.');
  });

  it('does not start again when Back shows the page with an old server time', () => {
    const props = { expiresAt: at(NOW + HOUR), serverNow: NOW + 1, onExpired: vi.fn() };
    const first = render(<HoldCountdown {...props} />);
    first.unmount();
    wait(30 * 60_000);
    const { container } = render(<HoldCountdown {...props} />);
    wait(0);
    expect(container).toHaveTextContent('เหลือเวลาอีก 30 นาที');
  });

  it('has the state read again at zero, once at a time', () => {
    const onExpired = vi.fn();
    const { container } = render(
      <HoldCountdown expiresAt={at(NOW + 10_000)} serverNow={NOW + 2} onExpired={onExpired} />,
    );
    wait(9000);
    expect(onExpired).not.toHaveBeenCalled();
    wait(3000);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(container).toHaveTextContent('หมดเวลากันห้องแล้ว');
    wait(3000);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('is read out an hour and ten minutes before the end only', () => {
    render(
      <HoldCountdown expiresAt={at(NOW + 61 * 60_000)} serverNow={NOW + 3} onExpired={vi.fn()} />,
    );
    const spoken = screen.getByRole('status');
    expect(spoken).toBeEmptyDOMElement();
    wait(2 * 60_000);
    const first = spoken.textContent;
    expect(first).toContain('1 ชั่วโมง');
    wait(20 * 60_000);
    expect(spoken.textContent).toBe(first);
    wait(30 * 60_000);
    expect(spoken).toHaveTextContent('10 นาที');
  });
});
