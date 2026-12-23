import { describe, expect, it } from 'vitest';

import { makeSlot } from '@/test/visit-fixtures';

import { dayName, slotDays, slotTime, slotWhen } from './visit-options';

describe('the days and times of viewings', () => {
  it('are those of Bangkok, whatever the time zone of the phone', () => {
    // 00:30 on Friday in Bangkok is still Thursday in UTC.
    const slot = makeSlot('2026-12-25', '00:30');
    expect(slot.startsAt).toBe('2026-12-24T17:30:00.000Z');
    expect(slotTime(slot.startsAt)).toBe('00:30');
    expect(slotDays([slot])).toEqual([{ day: '2026-12-25', slots: [slot], isFull: false }]);
    expect(slotWhen(slot.startsAt)).toBe('วันศุกร์ 25 ธ.ค. 00:30 น.');
  });

  it('name today and tomorrow, and the weekday of others', () => {
    expect(dayName('2026-12-24', '2026-12-24')).toBe('วันนี้');
    expect(dayName('2026-12-25', '2026-12-24')).toBe('พรุ่งนี้');
    expect(dayName('2026-12-26', '2026-12-24')).toBe('เสาร์');
  });

  it('call a day full when none of its slots is free', () => {
    const slots = [
      makeSlot('2026-12-24', '10:00', 0),
      makeSlot('2026-12-24', '10:30', 1),
      makeSlot('2026-12-25', '10:00', 0),
    ];
    expect(slotDays(slots).map(({ isFull }) => isFull)).toEqual([false, true]);
  });
});
