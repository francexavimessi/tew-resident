/**
 * Room numbers made from a pattern (plan T4): the seed config, and later the admin's "create many
 * rooms" form (T25/T27), turn "floor 6, rooms 1–12" into 601…612 with the same rules.
 *
 * A template has exactly one room-number token and may have `{floor}`:
 *   {floor}  the floor number as it is (6, 10, 0)
 *   {n}      the room number without padding (1, 12)
 *   {nn}     two digits (01, 12)
 *   {nnn}    three digits (001, 012)
 * A prefix and a suffix are added around the result. Every number must be a valid room number:
 * letters, digits and `-`, at most 10 characters (the `rooms_number_ck` rule).
 */

/** Same rule as `rooms_number_ck` in the database. */
export const ROOM_NUMBER_PATTERN = /^[0-9A-Za-z-]{1,10}$/;

export const DEFAULT_ROOM_NUMBER_TEMPLATE = '{floor}{nn}';

/** One range can make at most this many rooms. */
export const MAX_ROOMS_PER_RANGE = 200;

export interface RoomNumberRange {
  /** Floor number, used by `{floor}`. */
  floor: number;
  /** First and last room number of the range, inclusive. */
  from: number;
  to: number;
  /** Defaults to `{floor}{nn}`. */
  template?: string;
  prefix?: string;
  suffix?: string;
}

export type RoomNumberingField = 'template' | 'floor' | 'from' | 'to' | 'prefix' | 'suffix';

/** A pattern that cannot make valid room numbers. `message` is Thai and shown to admins. */
export class RoomNumberingError extends Error {
  readonly field: RoomNumberingField;

  constructor(field: RoomNumberingField, message: string) {
    super(message);
    this.name = 'RoomNumberingError';
    this.field = field;
  }
}

export function isRoomNumber(value: string): boolean {
  return ROOM_NUMBER_PATTERN.test(value);
}

const NUMBER_TOKENS = { '{n}': 0, '{nn}': 2, '{nnn}': 3 } as const;
type NumberToken = keyof typeof NUMBER_TOKENS;
const TOKEN = /\{[^{}]*\}/g;

function isNumberToken(token: string): token is NumberToken {
  return Object.hasOwn(NUMBER_TOKENS, token);
}

/** The single room-number token of `template`. Throws for anything else in braces. */
function parseTemplate(template: string): NumberToken {
  const tokens: string[] = template.match(TOKEN) ?? [];
  if (/[{}]/.test(template.replace(TOKEN, ''))) {
    throw new RoomNumberingError('template', 'รูปแบบเลขห้องมีวงเล็บปีกกาที่ไม่ครบคู่');
  }
  const unknown = tokens.find((token) => token !== '{floor}' && !isNumberToken(token));
  if (unknown !== undefined) {
    throw new RoomNumberingError(
      'template',
      `รูปแบบเลขห้องใช้ได้เฉพาะ {floor}, {n}, {nn} และ {nnn} แต่พบ ${unknown}`,
    );
  }
  const numberTokens = tokens.filter(isNumberToken);
  const [token] = numberTokens;
  if (numberTokens.length !== 1 || token === undefined) {
    throw new RoomNumberingError('template', 'รูปแบบเลขห้องต้องมีเลขห้อง {n}, {nn} หรือ {nnn} หนึ่งตัวพอดี');
  }
  return token;
}

function checkRange({ from, to }: RoomNumberRange): void {
  for (const [field, value] of [
    ['from', from],
    ['to', to],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RoomNumberingError(field, 'เลขห้องต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป');
    }
  }
  if (from > to) {
    throw new RoomNumberingError('from', 'เลขห้องเริ่มต้นต้องไม่มากกว่าเลขห้องสุดท้าย');
  }
  if (to - from + 1 > MAX_ROOMS_PER_RANGE) {
    throw new RoomNumberingError(
      'to',
      `สร้างห้องได้ครั้งละไม่เกิน ${MAX_ROOMS_PER_RANGE.toLocaleString('en-US')} ห้อง`,
    );
  }
}

/** Every number of the range, in order. Throws RoomNumberingError when the pattern cannot work. */
export function roomNumbersFor(range: RoomNumberRange): string[] {
  const { floor, from, to, prefix = '', suffix = '' } = range;
  const template = range.template ?? DEFAULT_ROOM_NUMBER_TEMPLATE;
  const token = parseTemplate(template);
  checkRange(range);

  const usesFloor = template.includes('{floor}');
  if (usesFloor && (!Number.isSafeInteger(floor) || floor < 0)) {
    throw new RoomNumberingError(
      'floor',
      'ชั้นที่ใช้ {floor} ในเลขห้องต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป ใช้ prefix แทนสำหรับชั้นใต้ดิน',
    );
  }

  const width = NUMBER_TOKENS[token];
  if (width > 0 && String(to).length > width) {
    throw new RoomNumberingError(
      'to',
      `เลขห้อง ${to} ยาวเกิน ${width} หลักของ ${token} ใช้ {nnn} หรือ {n} แทน`,
    );
  }

  for (const [field, text] of [
    ['prefix', prefix],
    ['suffix', suffix],
  ] as const) {
    if (text !== '' && !/^[0-9A-Za-z-]+$/.test(text)) {
      throw new RoomNumberingError(field, 'ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ ตัวเลข และ -');
    }
  }

  const numbers: string[] = [];
  for (let n = from; n <= to; n += 1) {
    const body = template
      .replaceAll('{floor}', String(floor))
      .replace(token, width > 0 ? String(n).padStart(width, '0') : String(n));
    const number = `${prefix}${body}${suffix}`;
    if (!isRoomNumber(number)) {
      throw new RoomNumberingError(
        prefix.length >= suffix.length ? 'prefix' : 'suffix',
        `เลขห้อง "${number}" ไม่ถูกต้อง: ใช้ได้เฉพาะตัวอักษรภาษาอังกฤษ ตัวเลข และ - ยาวไม่เกิน 10 ตัว`,
      );
    }
    numbers.push(number);
  }
  return numbers;
}

/**
 * Numbers that appear more than once, each listed once (as first written) and sorted. Letter case
 * is ignored like in the database's unique index: `A101` and `a101` are the same room (AC-18).
 */
export function findDuplicateRoomNumbers(numbers: Iterable<string>): string[] {
  const firstSpelling = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const number of numbers) {
    const key = number.toLowerCase();
    const first = firstSpelling.get(key);
    if (first === undefined) firstSpelling.set(key, number);
    else duplicates.add(first);
  }
  return [...duplicates].sort();
}
