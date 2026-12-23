import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearVisitDraft, EMPTY_VISIT_DRAFT, readVisitDraft, saveVisitDraft } from './visit-draft';

const draft = { ...EMPTY_VISIT_DRAFT, contactName: 'สมหญิง ใจดี', roomNumbers: ['301'] };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: new Date('2026-12-24T03:00:00Z') });
});
afterEach(() => vi.useRealTimers());

describe('what was filled in for a viewing', () => {
  it('outlasts a reload, in this tab only', () => {
    saveVisitDraft(draft);
    expect(readVisitDraft()).toMatchObject(draft);
    expect(localStorage).toHaveLength(0);
  });

  it('is gone once it is cleared, and after 2 hours', () => {
    saveVisitDraft(draft);
    clearVisitDraft();
    expect(sessionStorage).toHaveLength(0);
    saveVisitDraft(draft);
    vi.advanceTimersByTime(2 * 3_600_000);
    expect(readVisitDraft()).toBeNull();
    expect(sessionStorage).toHaveLength(0);
  });

  it('is not trusted when somebody has edited it', () => {
    saveVisitDraft({ ...draft, roomNumbers: ['<b>โทร 1234</b>'] });
    expect(readVisitDraft()).toBeNull();
  });
});
