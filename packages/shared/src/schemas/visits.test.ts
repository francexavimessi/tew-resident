import { describe, expect, it } from 'vitest';

import { visitRequestSchema, visitScheduleChangesSchema, visitsQuerySchema } from './visits';

const issuesOf = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (result.error?.issues ?? []).map(({ path }) => path.join('.'));

describe('the schedule of viewings', () => {
  const check = (changes: object) => issuesOf(visitScheduleChangesSchema.safeParse(changes));
  const range = (startTime: string, endTime: string, weekday = 1) => ({
    weekday,
    startTime,
    endTime,
  });

  it.each([
    ['slotMinutes', 15, 180],
    ['capacityPerSlot', 1, 20],
    ['horizonDays', 1, 60],
  ])('%s from %i to %i', (field, min, max) => {
    expect(check({ [field]: min })).toEqual([]);
    expect(check({ [field]: max })).toEqual([]);
    for (const value of [min - 1, max + 1, min + 0.5])
      expect(check({ [field]: value })).toEqual([field]);
  });

  it('ranges of one day may touch but not overlap', () => {
    expect(check({ hours: [range('13:00', '17:00'), range('10:00', '13:00')] })).toEqual([]);
    expect(check({ hours: [range('10:00', '12:00'), range('10:00', '12:00', 2)] })).toEqual([]);
    expect(check({ hours: [range('10:00', '12:00'), range('11:59', '13:00')] })).toEqual([
      'hours.1',
    ]);
    expect(check({ hours: [range('11:00', '12:00'), range('10:00', '17:00')] })).toEqual([
      'hours.0',
    ]);
  });

  it('a range ends after it starts, at real times', () => {
    expect(check({ hours: [range('12:00', '12:00')] })).toEqual(['hours.0.endTime']);
    expect(check({ hours: [range('09:60', '24:00')] })).toEqual([
      'hours.0.startTime',
      'hours.0.endTime',
    ]);
    expect(check({ hours: [range('10:00', '12:00', 7)] })).toEqual(['hours.0.weekday']);
  });

  it('a day is closed once', () => {
    const day = { date: '2026-12-31', note: ' ' };
    expect(visitScheduleChangesSchema.parse({ closures: [day] })).toEqual({
      closures: [{ date: '2026-12-31', note: null }],
    });
    expect(check({ closures: [day, day] })).toEqual(['closures.1.date']);
    expect(check({ closures: [{ date: '31/12/2569' }] })).toEqual(['closures.0.date']);
  });

  it('nothing to save is an error', () => {
    expect(check({})).toEqual(['']);
  });
});

describe('a request for a viewing', () => {
  const form = {
    slotStartsAt: '2026-12-24T10:00:00+07:00',
    roomNumbers: ['301', 'a102'],
    contactName: 'ผู้นัด',
    contactPhone: '081-234 5678',
    contactEmail: 'A@Example.test',
    consent: true,
    turnstileToken: 'token',
  };
  const check = (changes: object) =>
    issuesOf(visitRequestSchema.safeParse({ ...form, ...changes }));

  it('is normalized', () => {
    expect(visitRequestSchema.parse({ ...form, note: ' มา 2 คน ' })).toMatchObject({
      slotStartsAt: '2026-12-24T03:00:00.000Z',
      contactPhone: '0812345678',
      contactEmail: 'a@example.test',
      note: 'มา 2 คน',
    });
  });

  it.each([
    [{ roomNumbers: [] }, 'roomNumbers'],
    [{ roomNumbers: ['1', '2', '3', '4', '5', '6'] }, 'roomNumbers'],
    [{ roomNumbers: ['a1', 'A1'] }, 'roomNumbers'],
    [{ roomNumbers: ['../1'] }, 'roomNumbers.0'],
    [{ slotStartsAt: '2026-12-24 10:00' }, 'slotStartsAt'],
    [{ consent: false }, 'consent'],
    [{ consent: 'true' }, 'consent'],
    [{ note: 'ก'.repeat(501) }, 'note'],
    [{ status: 'CONFIRMED' }, ''],
  ])('%j is refused', (changes, field) => {
    expect(check(changes)).toEqual([field]);
  });
});

describe('the days of a list', () => {
  it('are at most 62, in order', () => {
    const check = (from: string, to: string) => issuesOf(visitsQuerySchema.safeParse({ from, to }));
    expect(check('2026-12-01', '2027-01-31')).toEqual([]);
    expect(check('2026-12-01', '2027-02-01')).toEqual(['to']);
    expect(check('2026-12-02', '2026-12-01')).toEqual(['to']);
  });
});
