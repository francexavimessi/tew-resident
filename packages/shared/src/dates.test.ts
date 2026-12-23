import { afterEach, describe, expect, it, vi } from 'vitest';

import { BANGKOK_TIME_ZONE, formatThaiDate, formatThaiDateTime, formatThaiDayTime } from './dates';

describe('formatThaiDate', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows the Buddhist Era year and a short Thai month', () => {
    expect(formatThaiDate(new Date('2027-01-05T03:00:00Z'))).toBe('5 ม.ค. 2570');
    expect(formatThaiDate(new Date('2026-12-16T05:00:00Z'))).toBe('16 ธ.ค. 2569');
  });

  it('can show the full month name', () => {
    expect(formatThaiDate(new Date('2027-01-05T03:00:00Z'), { month: 'long' })).toBe(
      '5 มกราคม 2570',
    );
  });

  it('uses the Bangkok date, not UTC, around midnight', () => {
    // 00:30 on 1 Jan 2027 in Bangkok is still 31 Dec 2026 in UTC.
    expect(formatThaiDate('2026-12-31T17:30:00Z')).toBe('1 ม.ค. 2570');
    expect(formatThaiDate('2026-12-31T16:59:59Z')).toBe('31 ธ.ค. 2569');
  });

  it('does not depend on the server time zone', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(formatThaiDate('2026-12-31T17:30:00Z')).toBe('1 ม.ค. 2570');
  });

  it('accepts a Date, an ISO string or epoch milliseconds', () => {
    const iso = '2027-01-05T03:00:00Z';
    expect(formatThaiDate(iso)).toBe('5 ม.ค. 2570');
    expect(formatThaiDate(Date.parse(iso))).toBe('5 ม.ค. 2570');
  });

  it('throws on an invalid date instead of printing "Invalid Date"', () => {
    expect(() => formatThaiDate('not a date')).toThrow(RangeError);
  });

  it('names the time zone it uses', () => {
    expect(BANGKOK_TIME_ZONE).toBe('Asia/Bangkok');
  });
});

describe('formatThaiDateTime', () => {
  it('adds the 24-hour Bangkok time with "น."', () => {
    expect(formatThaiDateTime('2026-12-31T17:30:00Z')).toBe('1 ม.ค. 2570 00:30 น.');
    expect(formatThaiDateTime('2027-01-05T07:05:00Z')).toBe('5 ม.ค. 2570 14:05 น.');
  });
});

describe('formatThaiDayTime', () => {
  it('shows day, month and Bangkok time without the year', () => {
    expect(formatThaiDayTime('2026-12-20T03:00:00Z')).toBe('20 ธ.ค. 10:00');
    expect(formatThaiDayTime('2026-12-20T17:05:00Z')).toBe('21 ธ.ค. 00:05');
  });
});
