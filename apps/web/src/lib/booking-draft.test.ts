import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDraft, DRAFT_HOURS, readDraft, saveDraft } from './booking-draft';

const draft = {
  contactName: 'สมหญิง ใจดี',
  contactPhone: '0812345678',
  contactEmail: 'a@example.com',
  moveInDate: '2027-01-05',
  hadSlip: true,
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: new Date('2026-12-24T03:00:00Z') });
});
afterEach(() => vi.useRealTimers());

describe('what was typed in a booking form', () => {
  it('outlasts a reload, in this tab only', () => {
    saveDraft(draft);
    expect(readDraft()).toMatchObject(draft);
    expect(localStorage).toHaveLength(0);
  });

  it(`is gone once it is cleared, and after ${DRAFT_HOURS} hours`, () => {
    saveDraft(draft);
    clearDraft();
    expect(sessionStorage).toHaveLength(0);
    saveDraft(draft);
    vi.advanceTimersByTime(DRAFT_HOURS * 3_600_000);
    expect(readDraft()).toBeNull();
    expect(sessionStorage).toHaveLength(0);
  });
});
