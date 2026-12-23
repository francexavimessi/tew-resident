import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearPending, PENDING_HOURS, readPending, savePending } from './pending-request';

const ID = '7b0e0c9e-6c1f-4f0e-9a55-0d8a4c1f2b11';
const pending = () => ({
  verificationId: ID,
  maskedEmail: 'so***@example.com',
  codeSentAt: Date.now(),
  subject: '301',
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: new Date('2026-12-24T03:00:00Z') });
});
afterEach(() => vi.useRealTimers());

describe('a request that waits for its code', () => {
  it('is found again after a reload, and after the app that showed the page was closed', () => {
    savePending('booking', pending());
    expect(readPending('booking')).toMatchObject({ verificationId: ID, subject: '301' });
    sessionStorage.clear();
    expect(readPending('booking')).toMatchObject({ verificationId: ID });
  });

  it('keeps a lookup in this tab only: the device may be shared', () => {
    savePending('lookup', { ...pending(), subject: '' });
    expect(localStorage).toHaveLength(0);
    expect(readPending('lookup')).not.toBeNull();
    expect(readPending('booking')).toBeNull();
  });

  it(`is forgotten after ${PENDING_HOURS} hours, on the device too`, () => {
    savePending('booking', pending());
    vi.advanceTimersByTime(PENDING_HOURS * 3_600_000);
    expect(readPending('booking')).toBeNull();
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it('leaves nothing once it is cleared', () => {
    savePending('booking', pending());
    clearPending('booking');
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it('ignores what it did not write', () => {
    sessionStorage.setItem('tr_pending_booking', '{"verificationId":"../../x"}');
    expect(readPending('booking')).toBeNull();
    sessionStorage.setItem('tr_pending_booking', 'no json');
    expect(readPending('booking')).toBeNull();
  });

  it('does without storage that the browser blocks', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => savePending('booking', pending())).not.toThrow();
    blocked.mockRestore();
  });
});
