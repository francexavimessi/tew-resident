/**
 * Money is always an integer number of satang (1 baht = 100 satang). Never use floats for money.
 * This module is the only place that converts between baht text and satang.
 */

/** Largest amount a Postgres `integer` column can hold. */
export const MAX_SATANG = 2_147_483_647;

const SATANG_PER_BAHT = 100;

/** Largest whole-baht amount that still fits once it is turned into satang: 21,474,836. */
export const MAX_BAHT = Math.floor(MAX_SATANG / SATANG_PER_BAHT);

export class MoneyParseError extends Error {
  constructor() {
    super('จำนวนเงินไม่ถูกต้อง ใส่ตัวเลขที่มีทศนิยมไม่เกิน 2 ตำแหน่ง');
    this.name = 'MoneyParseError';
  }
}

interface SatangParts {
  sign: '' | '-';
  baht: number;
  satang: number;
}

function splitSatang(amount: number): SatangParts {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError('amount must be an integer number of satang');
  }
  const abs = Math.abs(amount);
  const satang = abs % SATANG_PER_BAHT;
  return {
    sign: amount < 0 ? '-' : '',
    baht: (abs - satang) / SATANG_PER_BAHT,
    satang,
  };
}

function groupThousands(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function twoDigits(satang: number): string {
  return satang.toString().padStart(2, '0');
}

/**
 * For prices, rent and move-in costs: whole baht ("4,500 บาท").
 * If the amount has satang it shows exactly two decimals, never rounded ("4,500.50 บาท").
 */
export function formatBaht(amount: number): string {
  return `${priceDigits(amount)} บาท`;
}

/** The digits of formatBaht without the unit: "4,500", "4,500.50", "-500". */
function priceDigits(amount: number, prefix = ''): string {
  const { sign, baht, satang } = splitSatang(amount);
  const fraction = satang === 0 ? '' : `.${twoDigits(satang)}`;
  return `${sign}${prefix}${groupThousands(baht)}${fraction}`;
}

/** For bill amounts (AC-19): always two decimals ("5,056.99 บาท", "4,500.00 บาท"). */
export function formatBahtExact(amount: number): string {
  const { sign, baht, satang } = splitSatang(amount);
  return `${sign}${groupThousands(baht)}.${twoDigits(satang)} บาท`;
}

/** A rent range with one unit: "3,000–6,500 บาท", or "4,500 บาท" when both ends are equal. */
export function formatBahtRange(min: number, max: number): string {
  if (min === max) return formatBaht(min);
  return `${priceDigits(min)}–${priceDigits(max)} บาท`;
}

/** For machine-readable prices such as schema.org `Offer.price`: "4500.00" (no grouping, no unit). */
export function formatBahtDecimal(amount: number): string {
  const { sign, baht, satang } = splitSatang(amount);
  return `${sign}${baht}.${twoDigits(satang)}`;
}

/** For schema.org `priceRange`: "฿3,000" (the digits of formatBaht, with the baht sign). */
export function formatBahtSymbol(amount: number): string {
  return priceDigits(amount, '฿');
}

// Digits with optional, correctly grouped thousands separators, then up to 2 decimals.
const BAHT_TEXT = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parses baht typed by a person ("4500.5", "4,500") into satang (450050, 450000)
 * using integer arithmetic only. Throws MoneyParseError for anything else, including
 * more than 2 decimals, signs, exponents and amounts above MAX_SATANG.
 */
export function parseBahtToSatang(text: string): number {
  const match = BAHT_TEXT.exec(text.trim());
  if (!match) throw new MoneyParseError();

  const bahtDigits = (match[1] ?? '').replaceAll(',', '');
  const satangDigits = (match[2] ?? '').padEnd(2, '0');

  // A digit string longer than MAX_SATANG cannot fit; checking first keeps the maths exact.
  if (bahtDigits.replace(/^0+/, '').length > String(MAX_SATANG).length) {
    throw new MoneyParseError();
  }
  const amount = Number(bahtDigits) * SATANG_PER_BAHT + Number(satangDigits);
  if (amount > MAX_SATANG) throw new MoneyParseError();
  return amount;
}
