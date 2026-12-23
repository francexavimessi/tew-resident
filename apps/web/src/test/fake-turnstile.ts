import { act } from '@testing-library/react';
import { vi } from 'vitest';

import type { TurnstileOptions } from '@/lib/turnstile';

export const TEST_SITE_KEY = '1x00000000000000000000AA';

/** Stands in for Cloudflare's script. The last widget that was rendered is the one it speaks for. */
export function fakeTurnstile() {
  let options: TurnstileOptions | undefined;
  const api = {
    render: vi.fn((_container: HTMLElement, given: TurnstileOptions) => {
      options = given;
      return 'widget-1';
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  window.turnstile = api;
  type Event = Exclude<keyof TurnstileOptions & `${string}callback`, 'callback'>;
  return {
    ...api,
    /** Waits for the widget, then lets the visitor through. */
    async pass(token = 'token-1') {
      await vi.waitFor(() => {
        if (!options) throw new Error('no widget yet');
      });
      act(() => options?.callback(token));
    },
    async tell(event: Event) {
      await vi.waitFor(() => {
        if (!options) throw new Error('no widget yet');
      });
      act(() => void options?.[event]());
    },
  };
}
