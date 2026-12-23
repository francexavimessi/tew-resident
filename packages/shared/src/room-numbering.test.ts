import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ROOM_NUMBER_TEMPLATE,
  findDuplicateRoomNumbers,
  isRoomNumber,
  MAX_ROOMS_PER_RANGE,
  RoomNumberingError,
  roomNumbersFor,
} from './room-numbering';

function numbers(from: number, to: number, format: (n: number) => string): string[] {
  return Array.from({ length: to - from + 1 }, (_, i) => format(from + i));
}

describe('roomNumbersFor', () => {
  it('numbers floor 6, rooms 1–12 as 601…612 with the default template', () => {
    expect(DEFAULT_ROOM_NUMBER_TEMPLATE).toBe('{floor}{nn}');
    expect(roomNumbersFor({ floor: 6, from: 1, to: 12 })).toEqual(
      numbers(1, 12, (n) => `6${String(n).padStart(2, '0')}`),
    );
  });

  it('keeps every digit of a two-digit floor (floor 10 → 1001…)', () => {
    expect(roomNumbersFor({ floor: 10, from: 1, to: 3 })).toEqual(['1001', '1002', '1003']);
  });

  it('adds a prefix and a suffix', () => {
    expect(roomNumbersFor({ floor: 1, from: 1, to: 3, prefix: 'A' })).toEqual([
      'A101',
      'A102',
      'A103',
    ]);
    expect(roomNumbersFor({ floor: 2, from: 9, to: 10, suffix: '-B' })).toEqual(['209-B', '210-B']);
  });

  it('supports other templates: unpadded, three digits, no floor', () => {
    expect(roomNumbersFor({ floor: 6, from: 1, to: 2, template: '{floor}-{n}' })).toEqual([
      '6-1',
      '6-2',
    ]);
    expect(roomNumbersFor({ floor: 0, from: 8, to: 10, template: '{nnn}', prefix: 'G' })).toEqual([
      'G008',
      'G009',
      'G010',
    ]);
  });

  it('makes one room when from equals to', () => {
    expect(roomNumbersFor({ floor: 3, from: 7, to: 7 })).toEqual(['307']);
  });

  it.each([
    ['no number token', { template: '{floor}' }, 'template'],
    ['two number tokens', { template: '{nn}{n}' }, 'template'],
    ['an unknown token', { template: '{floor}{x}' }, 'template'],
    ['an unclosed brace', { template: '{floor}{nn' }, 'template'],
    ['from after to', { from: 5, to: 4 }, 'from'],
    ['a fractional number', { from: 1.5 }, 'from'],
    ['a negative number', { from: -1 }, 'from'],
    ['a number wider than {nn}', { from: 99, to: 100 }, 'to'],
    ['a negative floor in {floor}', { floor: -1 }, 'floor'],
    ['characters rooms cannot have', { prefix: 'ห้อง' }, 'prefix'],
    ['a space', { suffix: ' B' }, 'suffix'],
    ['numbers longer than 10 characters', { prefix: 'BUILDING' }, 'prefix'],
    ['too many rooms at once', { from: 0, to: MAX_ROOMS_PER_RANGE, template: '{nnn}' }, 'to'],
  ])('refuses %s with a Thai message naming the field', (_case, overrides, field) => {
    const range = { floor: 1, from: 1, to: 3, ...overrides };
    let caught: unknown;
    try {
      roomNumbersFor(range);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RoomNumberingError);
    const error = caught as RoomNumberingError;
    expect(error.field).toBe(field);
    expect(error.message).toMatch(/[฀-๿]/);
  });
});

describe('findDuplicateRoomNumbers', () => {
  it('lists each repeated number once, sorted', () => {
    expect(findDuplicateRoomNumbers(['101', '102', '101', 'A1', 'B', 'A1', '101'])).toEqual([
      '101',
      'A1',
    ]);
  });

  it('finds overlapping ranges on the same floor', () => {
    const all = [
      ...roomNumbersFor({ floor: 1, from: 1, to: 5 }),
      ...roomNumbersFor({ floor: 1, from: 4, to: 8 }),
    ];
    expect(findDuplicateRoomNumbers(all)).toEqual(['104', '105']);
  });

  it('ignores letter case like the database, and names the first spelling (AC-18)', () => {
    expect(findDuplicateRoomNumbers(['A101', 'a101', '102'])).toEqual(['A101']);
    expect(findDuplicateRoomNumbers(['b2', 'B2', 'B2', 'A1', 'a1'])).toEqual(['A1', 'b2']);
  });

  it('is empty when every number is unique', () => {
    expect(findDuplicateRoomNumbers(['A101', 'A102', '102'])).toEqual([]);
    expect(findDuplicateRoomNumbers([])).toEqual([]);
  });
});

describe('isRoomNumber', () => {
  it('matches the rooms_number_ck rule', () => {
    expect(isRoomNumber('301')).toBe(true);
    expect(isRoomNumber('A-101')).toBe(true);
    expect(isRoomNumber('ABCDEFGHIJ')).toBe(true);
    expect(isRoomNumber('ABCDEFGHIJK')).toBe(false);
    expect(isRoomNumber('')).toBe(false);
    expect(isRoomNumber('30 1')).toBe(false);
    expect(isRoomNumber('../etc')).toBe(false);
    expect(isRoomNumber('ห้อง1')).toBe(false);
  });
});
