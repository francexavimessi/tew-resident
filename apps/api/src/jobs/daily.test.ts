import { describe, expect, it } from 'vitest';

import { DAILY_RETRY_MS, dueSlot, latestSlot } from './daily';

const at = (time: string) => new Date(`${time}+07:00`);
const minutes = (count: number) => count * 60_000;
const after = (time: Date, ms: number) => new Date(time.getTime() + ms);

describe('latestSlot', () => {
  it('is today once it is that time in Bangkok, before that yesterday', () => {
    expect(latestSlot(at('2027-03-02T04:00:00'), '04:00')).toEqual(at('2027-03-02T04:00:00'));
    expect(latestSlot(at('2027-03-02T03:59:59.999'), '04:00')).toEqual(at('2027-03-01T04:00:00'));
    // 23:00 UTC on the day before, and the first day of a year.
    expect(latestSlot(new Date('2026-12-31T23:00:00Z'), '04:00')).toEqual(
      new Date('2026-12-31T21:00:00Z'),
    );
  });
});

describe('dueSlot', () => {
  const slot = at('2027-03-02T04:00:00');
  const yesterday = at('2027-03-01T04:00:07');

  it('is due from 04:00 on, once', () => {
    const before = { lastRunAt: yesterday, lastOkAt: yesterday };
    expect(dueSlot({ now: at('2027-03-02T03:59:59'), ...before }, '04:00')).toBeNull();
    expect(dueSlot({ now: slot, ...before }, '04:00')).toEqual(slot);
    const done = { lastRunAt: slot, lastOkAt: slot };
    for (const now of ['2027-03-02T04:01:00', '2027-03-02T23:59:00', '2027-03-03T03:59:59']) {
      expect(dueSlot({ now: at(now), ...done }, '04:00')).toBeNull();
    }
  });

  it('is due at once, and only once, when the worker was down at that time or for days', () => {
    const now = at('2027-03-09T13:30:00');
    expect(dueSlot({ now, lastRunAt: yesterday, lastOkAt: yesterday }, '04:00')).toEqual(
      at('2027-03-09T04:00:00'),
    );
    expect(dueSlot({ now: after(now, 60_000), lastRunAt: now, lastOkAt: now }, '04:00')).toBeNull();
  });

  it('is due when it has never run', () => {
    expect(dueSlot({ now: slot, lastRunAt: null, lastOkAt: null }, '04:00')).toEqual(slot);
  });

  it('a run by hand shortly before does not replace the one of the night', () => {
    const byHand = at('2027-03-02T03:30:00');
    expect(dueSlot({ now: slot, lastRunAt: byHand, lastOkAt: byHand }, '04:00')).toEqual(slot);
  });

  it('is tried again some time after it failed', () => {
    const failed = { lastRunAt: after(slot, 5000), lastOkAt: yesterday };
    expect(dueSlot({ now: after(slot, minutes(5)), ...failed }, '04:00')).toBeNull();
    const later = after(failed.lastRunAt, DAILY_RETRY_MS);
    expect(dueSlot({ now: later, ...failed }, '04:00')).toEqual(slot);
  });

  it('does not run twice when the clock steps back over the time', () => {
    // It ran for 04:00, which is what was recorded, and now it is a little before 04:00 again.
    const done = { lastRunAt: slot, lastOkAt: slot };
    expect(dueSlot({ now: after(slot, -100), ...done }, '04:00')).toBeNull();
    expect(dueSlot({ now: slot, ...done }, '04:00')).toBeNull();
  });

  it('does not wait for a time that a wrong clock recorded far ahead', () => {
    const ahead = at('2031-01-01T00:00:00');
    expect(dueSlot({ now: slot, lastRunAt: ahead, lastOkAt: ahead }, '04:00')).toEqual(slot);
  });
});
