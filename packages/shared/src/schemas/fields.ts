import { z } from 'zod';

/**
 * Building blocks of the forms of the back office (plan A4, T19). Text is stored as it was typed,
 * as plain text: markup stays visible text, because every page escapes it. An empty text means "not
 * set" and becomes null.
 */

export const NOTHING_TO_SAVE = 'ไม่มีข้อมูลที่จะบันทึก';
const UNKNOWN_FIELD = 'มีช่องข้อมูลที่ระบบไม่รู้จัก';
const INVALID = 'ข้อมูลไม่ถูกต้อง';
const REQUIRED = 'กรุณากรอกข้อมูลช่องนี้';
const BAD_CHARACTER = 'ข้อความมีอักขระที่ใช้ไม่ได้';
const HTTPS_ONLY = 'ต้องเป็นลิงก์ที่ขึ้นต้นด้วย https://';

const tooLong = (max: number) => `ต้องไม่เกิน ${max.toLocaleString('en-US')} ตัวอักษร`;

/** One line of text, trimmed. */
export const lineSchema = (max: number) =>
  z
    .string({ error: REQUIRED })
    .trim()
    .min(1, REQUIRED)
    .max(max, tooLong(max))
    .regex(/^\P{Cc}*$/u, BAD_CHARACTER);

/** Text of several lines, trimmed, with `\n` as the only line break. */
export const textSchema = (max: number) =>
  z
    .string({ error: REQUIRED })
    .transform((typed) => typed.replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .min(1, REQUIRED)
        .max(max, tooLong(max))
        .regex(/^[\P{Cc}\n\t]*$/u, BAD_CHARACTER),
    );

/** Null or an empty text clears the value. */
export const clearable = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess(
    (typed) => (typeof typed === 'string' && typed.trim() === '' ? null : typed),
    schema.nullable(),
  );

export const MAX_URL_LENGTH = 2000;

/** The https link this text is, in its normal form, or null. A user name or password is refused. */
export function parseHttpsUrl(typed: string): string | null {
  const text = typed.trim();
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  const isPlain = url.protocol === 'https:' && url.username === '' && url.password === '';
  return isPlain && url.href.length <= MAX_URL_LENGTH ? url.href : null;
}

export const httpsUrlSchema = z.string({ error: HTTPS_ONLY }).transform((typed, context) => {
  const url = parseHttpsUrl(typed);
  if (url !== null) return url;
  context.addIssue({ code: 'custom', message: HTTPS_ONLY });
  return z.NEVER;
});

/** A whole number within a range, ends included. */
export function wholeNumberSchema(min: number, max: number, unit = '') {
  const [low, high] = [min, max].map((value) => value.toLocaleString('en-US'));
  const message = `ต้องเป็นจำนวนเต็ม ${low}–${high}${unit && ` ${unit}`}`;
  return z.int({ error: message }).min(min, message).max(max, message);
}

/** Whole baht as satang, so a multiple of 100. */
export const wholeBahtSchema = (min: number, max: number) =>
  wholeNumberSchema(min, max, 'สตางค์').refine(
    (satang) => satang % 100 === 0,
    'ต้องเป็นจำนวนบาทเต็ม ไม่มีสตางค์',
  );

export const switchSchema = z.boolean({ error: 'กรุณาเลือกเปิดหรือปิด' });

const objectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys' ? UNKNOWN_FIELD : INVALID;

/** The body of a request. A field it does not know is an error, never silently dropped. */
export const bodySchema = <Shape extends z.ZodRawShape>(shape: Shape) =>
  z.strictObject(shape, { error: objectError });

/** A body that changes some fields and leaves the ones that are not sent as they are. */
export const changesSchema = <Shape extends z.ZodRawShape>(shape: Shape) =>
  bodySchema(shape)
    .partial()
    .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
      message: NOTHING_TO_SAVE,
    });

const INVALID_ID = 'รหัสรายการไม่ถูกต้อง';
export const idSchema = z.uuid({ error: INVALID_ID });
/** The `:id` of a path. */
export const idParamsSchema = z.object({ id: idSchema });

/** PUT …/order: every item of the list, each once, in the new order. */
export const orderSchema = bodySchema({
  ids: z
    .array(idSchema, { error: INVALID })
    .max(1000, INVALID)
    .refine((ids) => new Set(ids).size === ids.length, 'มีรายการซ้ำ'),
});

/** What a DELETE did: an item that rooms still use is archived instead. */
export const removalSchema = z.object({ result: z.enum(['DELETED', 'ARCHIVED']) }).strict();
export type Removal = z.output<typeof removalSchema>;

/** A filter in the query of a list. Left out or empty: everything. */
export const choiceSchema = <const Values extends readonly [string, ...string[]]>(
  values: Values,
  message: string,
) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(values, { error: message }).optional(),
  );

const PAGE = 'เลขหน้าไม่ถูกต้อง';
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

const pageNumber = (max: number, preset: number) =>
  z
    .string({ error: PAGE })
    .regex(/^[0-9]{1,6}$/, PAGE)
    .transform(Number)
    .refine((value) => value >= 1 && value <= max, PAGE)
    .default(preset);

/** `page` (from 1) and `pageSize` of a list. */
export const pageQueryShape = {
  page: pageNumber(100_000, 1),
  pageSize: pageNumber(MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE),
};

/** One page of a list, with how many items there are in all. */
export const pageSchema = <Item extends z.ZodType>(item: Item) =>
  z
    .object({
      items: z.array(item),
      page: z.int().min(1),
      pageSize: z.int().min(1),
      total: z.int().min(0),
    })
    .strict();
