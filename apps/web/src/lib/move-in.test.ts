import { describe, expect, it } from 'vitest';

import { moveInProblem, moveInRange } from './move-in';

describe('the days somebody can move in', () => {
  it('are from today in Bangkok, whatever the time zone, to a year ahead', () => {
    // 01:30 on the 25th in Bangkok, still the 24th in UTC.
    expect(moveInRange(new Date('2026-12-24T18:30:00Z'))).toEqual({
      first: '2026-12-25',
      last: '2027-12-25',
    });
  });

  it('end on 28 February after a leap day, as the database counts', () => {
    expect(moveInRange(new Date('2028-02-29T05:00:00Z')).last).toBe('2029-02-28');
  });

  it('are explained when the day is outside them', () => {
    const range = { first: '2026-12-25', last: '2027-12-25' };
    expect(moveInProblem('2026-12-24', range)).toMatch(/วันนี้หรือหลังจากนี้/);
    expect(moveInProblem('2570-01-05', range)).toMatch(/ปี ค.ศ./);
    expect(moveInProblem('2026-12-25', range)).toBeNull();
    expect(moveInProblem('2027-12-25', range)).toBeNull();
  });
});
