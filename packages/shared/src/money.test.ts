import { describe, expect, it } from 'vitest';

import {
  formatBaht,
  formatBahtDecimal,
  formatBahtExact,
  formatBahtRange,
  formatBahtSymbol,
  MAX_SATANG,
  MoneyParseError,
  parseBahtToSatang,
} from './money';

describe('formatBaht', () => {
  it('shows whole baht without decimals', () => {
    expect(formatBaht(450000)).toBe('4,500 บาท');
  });

  it('shows two decimals, without rounding, when there are satang', () => {
    expect(formatBaht(450050)).toBe('4,500.50 บาท');
    expect(formatBaht(450099)).toBe('4,500.99 บาท');
    expect(formatBaht(5)).toBe('0.05 บาท');
  });

  it('groups thousands', () => {
    expect(formatBaht(0)).toBe('0 บาท');
    expect(formatBaht(99900)).toBe('999 บาท');
    expect(formatBaht(123456789_00)).toBe('123,456,789 บาท');
  });

  it('keeps the sign of negative amounts (discounts)', () => {
    expect(formatBaht(-50000)).toBe('-500 บาท');
    expect(formatBaht(-150)).toBe('-1.50 บาท');
  });

  it('rejects amounts that are not safe integers', () => {
    expect(() => formatBaht(4500.5)).toThrow(RangeError);
    expect(() => formatBaht(Number.NaN)).toThrow(RangeError);
    expect(() => formatBaht(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe('formatBahtExact', () => {
  it('always shows two decimals', () => {
    expect(formatBahtExact(505699)).toBe('5,056.99 บาท');
    expect(formatBahtExact(450000)).toBe('4,500.00 บาท');
    expect(formatBahtExact(1)).toBe('0.01 บาท');
    expect(formatBahtExact(0)).toBe('0.00 บาท');
  });

  it('keeps the sign of negative amounts', () => {
    expect(formatBahtExact(-1234)).toBe('-12.34 บาท');
  });

  it('rejects amounts that are not safe integers', () => {
    expect(() => formatBahtExact(0.1)).toThrow(RangeError);
  });
});

describe('formatBahtRange', () => {
  it('shows the lowest and highest amount with one unit', () => {
    expect(formatBahtRange(300000, 650000)).toBe('3,000–6,500 บาท');
    expect(formatBahtRange(300050, 650000)).toBe('3,000.50–6,500 บาท');
  });

  it('shows one amount when both ends are the same', () => {
    expect(formatBahtRange(450000, 450000)).toBe('4,500 บาท');
  });
});

describe('formatBahtDecimal (machine-readable prices, e.g. schema.org Offer.price)', () => {
  it('has two decimals, a dot and no grouping or unit', () => {
    expect(formatBahtDecimal(450000)).toBe('4500.00');
    expect(formatBahtDecimal(123456789)).toBe('1234567.89');
    expect(formatBahtDecimal(5)).toBe('0.05');
    expect(formatBahtDecimal(0)).toBe('0.00');
  });

  it('keeps the sign and rejects amounts that are not safe integers', () => {
    expect(formatBahtDecimal(-150)).toBe('-1.50');
    expect(() => formatBahtDecimal(4500.5)).toThrow(RangeError);
  });
});

describe('formatBahtSymbol (schema.org priceRange)', () => {
  it('puts ฿ before the amount, with the same digits as formatBaht', () => {
    expect(formatBahtSymbol(300000)).toBe('฿3,000');
    expect(formatBahtSymbol(650000)).toBe('฿6,500');
    expect(formatBahtSymbol(450050)).toBe('฿4,500.50');
  });

  it('keeps the sign and rejects amounts that are not safe integers', () => {
    expect(formatBahtSymbol(-50000)).toBe('-฿500');
    expect(() => formatBahtSymbol(0.5)).toThrow(RangeError);
  });
});

describe('parseBahtToSatang', () => {
  it.each([
    ['4500', 450000],
    ['4500.5', 450050],
    ['4500.50', 450050],
    ['5056.99', 505699],
    ['0.01', 1],
    ['0', 0],
    ['4,500', 450000],
    ['1,234,567.89', 123456789],
    ['  4500  ', 450000],
  ])('parses %j as %i satang', (text, satang) => {
    expect(parseBahtToSatang(text)).toBe(satang);
  });

  it('returns an integer for values that would drift as floats', () => {
    // 0.1 + 0.2 style drift: 1.15 * 100 === 114.99999999999999 in floating point
    expect(parseBahtToSatang('1.15')).toBe(115);
    expect(parseBahtToSatang('4.35')).toBe(435);
  });

  it.each([
    '1.234',
    '',
    '   ',
    'abc',
    '-100',
    '+100',
    '1e3',
    '12.',
    '.5',
    '1,23',
    '12,34,567',
    '4 500',
    '٤٥٠٠',
    '๔๕๐๐',
  ])('rejects %j', (text) => {
    expect(() => parseBahtToSatang(text)).toThrow(MoneyParseError);
  });

  it('rejects amounts above the database integer limit', () => {
    expect(MAX_SATANG).toBe(2_147_483_647);
    expect(parseBahtToSatang('21474836.47')).toBe(MAX_SATANG);
    expect(() => parseBahtToSatang('21474836.48')).toThrow(MoneyParseError);
    expect(() => parseBahtToSatang('99999999999999999999')).toThrow(MoneyParseError);
  });

  it('gives a Thai error message', () => {
    expect(() => parseBahtToSatang('1.234')).toThrow(/จำนวนเงิน/);
  });
});
