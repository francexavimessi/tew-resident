import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const script = () => document.querySelector<HTMLScriptElement>('script[src*="turnstile"]');

beforeEach(() => vi.resetModules());
afterEach(() => {
  script()?.remove();
  delete window.turnstile;
  vi.useRealTimers();
});

describe('loadTurnstile', () => {
  it("loads Cloudflare's script once, from Cloudflare", async () => {
    const { loadTurnstile } = await import('./turnstile');
    const first = loadTurnstile();
    const second = loadTurnstile();
    expect(document.querySelectorAll('script[src*="turnstile"]')).toHaveLength(1);
    expect(script()?.src).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    );
    const api = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = api;
    script()?.dispatchEvent(new Event('load'));
    await expect(first).resolves.toBe(api);
    await expect(second).resolves.toBe(api);
  });

  it('fails when it is blocked, and can be tried again', async () => {
    const { loadTurnstile } = await import('./turnstile');
    const blocked = loadTurnstile();
    script()?.dispatchEvent(new Event('error'));
    await expect(blocked).rejects.toThrow();
    expect(script()).toBeNull();
    void loadTurnstile().catch(() => undefined);
    expect(script()).not.toBeNull();
  });

  it('gives up on a script that never answers', async () => {
    vi.useFakeTimers();
    const { loadTurnstile, LOAD_TIMEOUT_MS } = await import('./turnstile');
    const silent = loadTurnstile();
    const failed = expect(silent).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
    await failed;
  });
});
