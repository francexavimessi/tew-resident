import { describe, expect, it } from 'vitest';

import { computeMoveInCost, MOVE_IN_LABELS } from './move-in-cost';

const AIR = 'type-air';
const STUDIO = 'type-studio';

describe('computeMoveInCost', () => {
  it('adds first month rent, deposit and the fees of every type (AC-42: 4,500 + 9,000 + 500)', () => {
    const cost = computeMoveInCost({
      rentSatang: 450_000,
      depositSatang: 900_000,
      roomTypeId: AIR,
      fees: [{ label: 'ค่าทำความสะอาดก่อนเข้าอยู่', amountSatang: 50_000, roomTypeId: null }],
    });

    expect(cost).toEqual({
      items: [
        { label: MOVE_IN_LABELS.firstMonthRent, amountSatang: 450_000 },
        { label: MOVE_IN_LABELS.deposit, amountSatang: 900_000 },
        { label: 'ค่าทำความสะอาดก่อนเข้าอยู่', amountSatang: 50_000 },
      ],
      totalSatang: 1_400_000,
    });
    expect(MOVE_IN_LABELS).toEqual({ firstMonthRent: 'ค่าเช่าเดือนแรก', deposit: 'เงินประกัน' });
  });

  it('adds a fee for one room type only to rooms of that type, in the given order', () => {
    const fees = [
      { label: 'ค่าทำความสะอาด', amountSatang: 50_000, roomTypeId: null },
      { label: 'ค่าคีย์การ์ด', amountSatang: 30_000, roomTypeId: STUDIO },
      { label: 'ค่าติดตั้งอินเทอร์เน็ต', amountSatang: 20_000, roomTypeId: null },
    ];

    const studio = computeMoveInCost({
      rentSatang: 650_000,
      depositSatang: 1_300_000,
      roomTypeId: STUDIO,
      fees,
    });
    expect(studio.items.map((item) => item.label)).toEqual([
      MOVE_IN_LABELS.firstMonthRent,
      MOVE_IN_LABELS.deposit,
      'ค่าทำความสะอาด',
      'ค่าคีย์การ์ด',
      'ค่าติดตั้งอินเทอร์เน็ต',
    ]);
    expect(studio.totalSatang).toBe(650_000 + 1_300_000 + 50_000 + 30_000 + 20_000);

    const air = computeMoveInCost({ rentSatang: 450_000, depositSatang: 0, roomTypeId: AIR, fees });
    expect(air.items.map((item) => item.label)).not.toContain('ค่าคีย์การ์ด');
    expect(air.totalSatang).toBe(450_000 + 50_000 + 20_000);
  });

  it('keeps a zero deposit as its own line, so the breakdown always has the same first rows', () => {
    const cost = computeMoveInCost({
      rentSatang: 300_000,
      depositSatang: 0,
      roomTypeId: AIR,
      fees: [],
    });
    expect(cost.items).toEqual([
      { label: MOVE_IN_LABELS.firstMonthRent, amountSatang: 300_000 },
      { label: MOVE_IN_LABELS.deposit, amountSatang: 0 },
    ]);
    expect(cost.totalSatang).toBe(300_000);
  });

  it('refuses amounts that are not whole non-negative satang, instead of rounding', () => {
    const base = { rentSatang: 450_000, depositSatang: 900_000, roomTypeId: AIR, fees: [] };
    expect(() => computeMoveInCost({ ...base, rentSatang: 450_000.5 })).toThrow(RangeError);
    expect(() => computeMoveInCost({ ...base, depositSatang: -1 })).toThrow(RangeError);
    expect(() =>
      computeMoveInCost({
        ...base,
        fees: [{ label: 'x', amountSatang: Number.NaN, roomTypeId: null }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeMoveInCost({
        ...base,
        rentSatang: Number.MAX_SAFE_INTEGER,
        depositSatang: Number.MAX_SAFE_INTEGER,
      }),
    ).toThrow(RangeError);
  });
});
