import { describe, expect, it } from 'vitest';

import {
  checkInRequestSchema,
  checkOutRequestSchema,
  daySchema,
  reasonRequestSchema,
  storedBookingSchema,
} from './booking';

describe('booking contract', () => {
  it('accepts calendar days only', () => {
    for (const day of ['2027-01-05', '2028-02-29'])
      expect(daySchema.safeParse(day).success).toBe(true);
    for (const day of ['', '2027-02-29', '2027-1-5', '05/01/2570', '2027-01-05T00:00:00Z', null]) {
      expect(daySchema.safeParse(day).success).toBe(false);
    }
  });

  it('a reason is required and trimmed', () => {
    expect(reasonRequestSchema.parse({ reason: ' ห้องไม่พร้อม ' })).toEqual({
      reason: 'ห้องไม่พร้อม',
    });
    for (const reason of [undefined, '', '  \n ', 'ก'.repeat(501)]) {
      expect(reasonRequestSchema.safeParse({ reason }).success).toBe(false);
    }
  });

  it('meter readings are whole numbers from 0', () => {
    const body = { startDate: '2027-01-05', startWaterReading: 0, startElectricReading: 12 };
    expect(checkInRequestSchema.parse(body)).toEqual(body);
    for (const startWaterReading of [-1, 1.5, '12', undefined, 10_000_000]) {
      expect(checkInRequestSchema.safeParse({ ...body, startWaterReading }).success).toBe(false);
    }
  });

  it('a room is AVAILABLE or MAINTENANCE after check-out', () => {
    const endDate = '2027-01-05';
    expect(checkOutRequestSchema.safeParse({ endDate, roomStatus: 'MAINTENANCE' }).success).toBe(
      true,
    );
    expect(checkOutRequestSchema.safeParse({ endDate, roomStatus: 'RESERVED' }).success).toBe(
      false,
    );
  });

  it('what was stored can be read again', () => {
    const stored = {
      roomId: '11111111-1111-4111-8111-111111111111',
      moveInDate: '2027-01-05',
      contactName: 'สมชาย ทดสอบ',
      contactPhone: '081-234 5678',
    };
    const once = storedBookingSchema.parse(stored);
    expect(once.contactPhone).toBe('0812345678');
    expect(storedBookingSchema.parse(once)).toEqual(once);
  });
});
