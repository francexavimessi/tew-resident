import { expect, it, vi } from 'vitest';

import { isGoingAway } from './going-away';
import { goTo } from './navigate';

it('tells that the site itself leaves the page, so that nobody is asked', () => {
  vi.stubGlobal('location', { ...window.location, assign: vi.fn() });
  try {
    expect(isGoingAway()).toBe(false);
    void goTo('/admin/bookings');
    expect(isGoingAway()).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
