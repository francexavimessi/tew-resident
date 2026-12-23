import { describe, expect, it } from 'vitest';

import { addDays, bangkokDayOf, type VisitSchedule, visitSlotAt, visitSlots } from './visit-slots';

// Wednesday 23 December 2026, 09:59 in Bangkok.
const NOW = new Date('2026-12-23T02:59:00Z');
const everyDay = (startTime: string, endTime: string) =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime, endTime }));

const schedule = (changes: Partial<VisitSchedule> = {}): VisitSchedule => ({
  visitsEnabled: true,
  slotMinutes: 30,
  capacityPerSlot: 2,
  horizonDays: 14,
  hours: everyDay('10:00', '12:00'),
  closures: [],
  ...changes,
});

const bangkok = (time: Date) => new Date(time.getTime() + 7 * 3_600_000).toISOString().slice(0, 16);
const starts = (...args: Parameters<typeof visitSlots>) =>
  visitSlots(...args).map(({ startsAt }) => bangkok(startsAt));
const today = { from: '2026-12-23', to: '2026-12-23' };

describe('visitSlots', () => {
  it.each([
    [30, ['10:00', '10:30', '11:00', '11:30']],
    [45, ['10:00', '10:45']],
    [120, ['10:00']],
    [121, []],
  ])('%i minutes: only whole slots, one after the other', (slotMinutes, times) => {
    expect(starts(schedule({ slotMinutes }), NOW, today)).toEqual(
      times.map((time) => `2026-12-23T${time}`),
    );
  });

  it('gives both ends as instants', () => {
    expect(visitSlots(schedule(), NOW, today)[0]).toEqual({
      startsAt: new Date('2026-12-23T03:00:00Z'),
      endsAt: new Date('2026-12-23T03:30:00Z'),
    });
  });

  it('several ranges on one day come in order of time, however they are listed', () => {
    const hours = [
      { weekday: 3, startTime: '13:00', endTime: '14:00' },
      { weekday: 3, startTime: '09:00', endTime: '10:30' },
      { weekday: 4, startTime: '08:00', endTime: '08:30' },
    ];
    expect(starts(schedule({ hours }), NOW, { from: '2026-12-23', to: '2026-12-24' })).toEqual([
      '2026-12-23T10:00',
      '2026-12-23T13:00',
      '2026-12-23T13:30',
      '2026-12-24T08:00',
    ]);
  });

  it('a slot is offered until the moment it starts, not at it', () => {
    const at = (now: string) => starts(schedule(), new Date(now), today)[0];
    expect(at('2026-12-23T02:59:59.999Z')).toBe('2026-12-23T10:00');
    expect(at('2026-12-23T03:00:00.000Z')).toBe('2026-12-23T10:30');
  });

  it('leaves out closed days, and has none while viewings are off', () => {
    const closures = [{ date: '2026-12-24', note: null }];
    const days = new Set(
      starts(schedule({ closures, horizonDays: 2 }), NOW).map((time) => time.slice(0, 10)),
    );
    expect([...days]).toEqual(['2026-12-23', '2026-12-25']);
    expect(visitSlots(schedule({ visitsEnabled: false }), NOW)).toEqual([]);
  });

  it('goes up to the end of the last day of the horizon, whatever is asked for', () => {
    const all = starts(schedule({ horizonDays: 1 }), NOW, { from: '2020-01-01', to: '2030-01-01' });
    expect(all.at(-1)).toBe('2026-12-24T11:30');
    expect(all).toHaveLength(8);
    expect(visitSlots(schedule(), NOW, { from: '2027-01-07' })).toEqual([]);
    expect(visitSlots(schedule(), NOW, { from: '2026-12-25', to: '2026-12-24' })).toEqual([]);
  });

  it('days, weekdays and closures change at midnight in Bangkok, not in UTC', () => {
    // 23:50 on Wednesday in Bangkok, and still Wednesday 16:50 in UTC.
    const late = new Date('2026-12-23T16:50:00Z');
    const hours = [
      { weekday: 3, startTime: '23:00', endTime: '23:59' },
      { weekday: 4, startTime: '00:00', endTime: '01:00' },
    ];
    const near = schedule({ hours, horizonDays: 1 });
    expect(starts(near, late)).toEqual(['2026-12-24T00:00', '2026-12-24T00:30']);
    const closed = { ...near, closures: [{ date: '2026-12-24', note: null }] };
    expect(starts(closed, late)).toEqual([]);
    // Ten minutes later it is Thursday, so the horizon reaches one day further.
    expect(bangkokDayOf(new Date('2026-12-23T17:00:00Z'))).toBe('2026-12-24');
  });
});

describe('visitSlotAt', () => {
  it('finds a slot by its exact start only', () => {
    const at = (time: string) => visitSlotAt(schedule(), NOW, new Date(time));
    expect(at('2026-12-23T03:30:00Z')?.endsAt).toEqual(new Date('2026-12-23T04:00:00Z'));
    expect(at('2026-12-23T03:15:00Z')).toBeUndefined();
    expect(at('2026-12-22T03:30:00Z')).toBeUndefined();
    expect(at('2027-02-23T03:30:00Z')).toBeUndefined();
  });
});

it('addDays crosses months and years', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
});
