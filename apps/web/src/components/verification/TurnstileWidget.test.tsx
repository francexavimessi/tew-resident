import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONTACT } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';

import { TurnstileWidget, useTurnstile } from './TurnstileWidget';

function Probe() {
  const captcha = useTurnstile(TEST_SITE_KEY, 'booking');
  return (
    <>
      <pre>{captcha.token ?? 'no token'}</pre>
      <button onClick={captcha.reset}>sent</button>
      <TurnstileWidget captcha={captcha} contact={CONTACT} />
    </>
  );
}
const token = () => document.querySelector('pre')?.textContent;
const script = () => document.querySelector('script[src*="turnstile"]');

afterEach(() => {
  delete window.turnstile;
  script()?.remove();
  vi.useRealTimers();
});

describe('TurnstileWidget', () => {
  it('asks for a token of this form, and gives it', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    expect(token()).toBe('no token');
    await turnstile.pass('abc');
    expect(token()).toBe('abc');
    expect(turnstile.render.mock.calls[0]?.[1]).toMatchObject({
      sitekey: TEST_SITE_KEY,
      action: 'booking',
      language: 'th',
    });
  });

  it('asks for a new token after each request: one works once', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.pass();
    await userEvent.click(screen.getByRole('button', { name: 'sent' }));
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');
    expect(token()).toBe('no token');
    await turnstile.pass('second');
    expect(token()).toBe('second');
  });

  it('drops a token that has expired', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.pass();
    await turnstile.tell('expired-callback');
    expect(token()).toBe('no token');
  });

  it('says what to do when the visitor has to press something', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.tell('before-interactive-callback');
    expect(screen.getByRole('status')).toHaveTextContent('กดช่องด้านล่าง');
  });

  it('says so when the script is blocked, with another try and the phone and LINE', async () => {
    render(<Probe />);
    act(() => void script()?.dispatchEvent(new Event('error')));
    expect(await screen.findByRole('alert')).toHaveTextContent('ตรวจสอบความปลอดภัยไม่สำเร็จ');
    expect(screen.getByRole('link', { name: /โทร/ })).toBeVisible();
    const turnstile = fakeTurnstile();
    await userEvent.click(screen.getByRole('button', { name: 'ลองตรวจสอบอีกครั้ง' }));
    await turnstile.pass('later');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(token()).toBe('later');
  });

  it('goes on by itself when Turnstile recovers from an error', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.tell('error-callback');
    expect(screen.getByRole('alert')).toBeVisible();
    await turnstile.pass('recovered');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['still waits after a request that failed', null],
    ['has given up', 'error-callback' as const],
  ])('starts anew as soon as the network is back, when it %s', async (_, event) => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.pass();
    await userEvent.click(screen.getByRole('button', { name: 'sent' }));
    if (event) await turnstile.tell(event);
    act(() => void window.dispatchEvent(new Event('online')));
    await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalledTimes(2));
    expect(turnstile.remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await turnstile.pass('back');
    expect(token()).toBe('back');
  });

  it('keeps a token that is there when the network comes back', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.pass('good');
    act(() => void window.dispatchEvent(new Event('online')));
    expect(token()).toBe('good');
    expect(turnstile.render).toHaveBeenCalledTimes(1);
  });

  it('asks for another browser when this one cannot run it', async () => {
    const turnstile = fakeTurnstile();
    render(<Probe />);
    await turnstile.tell('unsupported-callback');
    expect(screen.getByRole('alert')).toHaveTextContent('Chrome หรือ Safari');
  });

  it('says that it takes long after ten seconds', () => {
    vi.useFakeTimers();
    render(<Probe />);
    expect(screen.getByRole('status')).not.toHaveTextContent('นานกว่าปกติ');
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.getByRole('status')).toHaveTextContent('นานกว่าปกติ');
  });

  it('is removed with the form', async () => {
    const turnstile = fakeTurnstile();
    const { unmount } = render(<Probe />);
    await turnstile.pass();
    unmount();
    expect(turnstile.remove).toHaveBeenCalledWith('widget-1');
  });
});
