import { createHash, randomUUID } from 'node:crypto';

import { fileTypeFromBuffer } from 'file-type';
import sharp, { type OutputInfo, type Sharp } from 'sharp';

import type { fileKind } from '../db/schema/enums';
import { MAX_UPLOAD_BYTES } from '../db/schema/files';
import { DomainError } from '../http/errors';
import type { StorageDriver } from './driver';
import { createWorkQueue } from './work-queue';

/**
 * The upload pipeline (T3, plan A1): checks what was sent, turns pictures into the variants the
 * site serves and writes them to storage. It never touches the database; the files service
 * (modules/files/service.ts) records the result in `files`.
 *
 *   - Type is judged by magic bytes only (`file-type`). The client's file name and declared type
 *     are never passed in. Allowed: JPEG, PNG and WebP for every kind; PDF for slips only.
 *     Never SVG (R6).
 *   - Pictures are decoded, turned upright by their EXIF orientation and encoded again without
 *     any metadata, so EXIF (GPS included), XMP, IPTC and comments are gone (AC-40, R13).
 *   - The cost of a picture is limited, not zero: size limits are checked on the header alone, it is
 *     decoded once (see `decodeUpright`), and only MAX_PICTURES_IN_PROGRESS are processed at a time
 *     in this process, with a short queue behind them. A picture at the limits still takes seconds
 *     of CPU and a few hundred MB, so routes need their own rate limits.
 *   - The original is never stored. Public kinds get `w480`/`w960`/`w1600` as AVIF and WebP plus
 *     `og.jpg` (1200×630); private pictures get `w1600.webp`, the payment QR a
 *     lossless `qr.png`; a PDF is kept as it is.
 *   - The id and storage key are made here: `<kind>/<id[0..2]>/<id>`, variants below it.
 */

export type FileKind = (typeof fileKind.enumValues)[number];

/** Kinds anyone may see through `/media`. Every other kind is private (`/api/files`). */
export const PUBLIC_FILE_KINDS = ['ROOM_PHOTO', 'DORM_IMAGE'] as const satisfies FileKind[];

export function isPublicKind(kind: FileKind): boolean {
  return (PUBLIC_FILE_KINDS as readonly FileKind[]).includes(kind);
}

/** Widths of the public variants. apps/web's image loader asks for exactly these. */
export const MEDIA_WIDTHS = [480, 960, 1600] as const;

export const OG_IMAGE = { width: 1200, height: 630 } as const;
export const OG_VARIANT = 'og.jpg';

/** Stored for every public picture, in this order. */
export const PUBLIC_VARIANTS = [
  ...MEDIA_WIDTHS.flatMap((width) => [`w${width}.avif`, `w${width}.webp`]),
  OG_VARIANT,
] as const;

/** The one variant of a private picture (slips, maintenance photos). */
export const PRIVATE_IMAGE_VARIANT = 'w1600.webp';
/** The one variant of a PAYMENT_QR: without loss, so it can still be scanned (AC-44). */
export const QR_VARIANT = 'qr.png';
/** Longest side of QR_VARIANT; a smaller picture keeps its size. */
const QR_MAX_SIDE = 1024;
/** A PDF slip, kept byte for byte. */
export const PDF_VARIANT = 'file.pdf';

/**
 * Pictures with more pixels than this are refused before decoding (decompression bombs, R6).
 * Phones take 12–24 MP by default; their full 48–50 MP mode is over the limit (and usually over
 * 5 MB too). Decoding needs up to 4 bytes per pixel, and more for a rotated or progressive picture.
 */
export const MAX_INPUT_PIXELS = 40_000_000;

/**
 * Longest side accepted, also the most WebP can hold. Pictures of few pixels but extreme length
 * (1×40,000,000) are tiny files that take very long to scale.
 */
export const MAX_INPUT_SIDE = 16_383;

/** Pictures processed at the same time by this process; the rest wait, then are refused (503). */
export const MAX_PICTURES_IN_PROGRESS = 2;
export const MAX_PICTURES_WAITING = 8;
/** Seconds after which a refused client may try again. */
const BUSY_RETRY_AFTER = 10;

/**
 * Size of the decoded picture every variant is made from: 24–32 MB. It is a pixel count, not a
 * longest side, so a tall picture (a portrait photo, a long slip screenshot) keeps the 1600 px
 * width of w1600 up to a ratio of about 1:3; a 4:3 photo becomes about 3266×2449.
 */
const WORKING_PIXELS = 8_000_000;

/** How many times longer than its frame a picture may be when og.jpg is cut from it. */
const MAX_OG_STRETCH = 4;

/** Variants encoded at the same time for one upload. */
const ENCODE_CONCURRENCY = 2;

// libvips would keep decoded pictures of finished uploads in memory for reuse; nothing reuses them.
sharp.cache(false);

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const PDF_TYPE = 'application/pdf';
const PDF_KINDS: readonly FileKind[] = ['DEPOSIT_SLIP', 'PAYMENT_SLIP'];

/** Thai messages for refused uploads (the multipart reader uses them too). */
export const UPLOAD_MESSAGES = {
  empty: 'กรุณาเลือกไฟล์',
  tooLarge: 'ไฟล์มีขนาดใหญ่เกิน 5 MB',
  tooManyPixels: 'รูปมีความละเอียดสูงเกินไป กรุณาย่อรูปก่อนอัปโหลด',
  imageOnly: 'รองรับเฉพาะไฟล์รูป JPG, PNG หรือ WebP',
  imageOrPdf: 'รองรับเฉพาะไฟล์รูป JPG, PNG, WebP หรือไฟล์ PDF',
  unreadable: 'เปิดไฟล์รูปไม่ได้ ไฟล์อาจเสีย กรุณาลองไฟล์อื่น',
  busy: 'ขณะนี้มีการอัปโหลดรูปจำนวนมาก กรุณารอสักครู่แล้วลองใหม่',
} as const;

const processPicture = createWorkQueue({
  concurrency: MAX_PICTURES_IN_PROGRESS,
  maxWaiting: MAX_PICTURES_WAITING,
  refuse: () =>
    new DomainError('SERVER_BUSY', UPLOAD_MESSAGES.busy, { retryAfter: BUSY_RETRY_AFTER }),
});

const ENCODE = {
  avif: { quality: 50, effort: 4 },
  webp: { quality: 80, effort: 4 },
  jpeg: { quality: 82, mozjpeg: true },
} as const;

const CONTENT_TYPES: Record<string, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  png: 'image/png',
  pdf: PDF_TYPE,
};

export interface UploadInput {
  kind: FileKind;
  /** The bytes as received. Nothing else about the upload (name, declared type) is trusted. */
  data: Buffer;
}

/** What was stored: exactly the columns of a `files` row, apart from owner and timestamps. */
export interface StoredUpload {
  id: string;
  kind: FileKind;
  storageKey: string;
  /** Type found in the bytes of the upload. */
  mime: string;
  /** Size of the upload as received. */
  sizeBytes: number;
  /** Lowercase hex SHA-256 of the upload as received. */
  sha256: string;
  /** Upright size of the picture; null for a PDF. */
  width: number | null;
  height: number | null;
  variants: string[];
}

export function storageKeyFor(kind: FileKind, id: string): string {
  return `${kind.toLowerCase()}/${id.slice(0, 2)}/${id}`;
}

export function variantKey(storageKey: string, variant: string): string {
  return `${storageKey}/${variant}`;
}

/** Content-Type of a stored variant, from its extension. */
export function contentTypeOf(variant: string): string {
  const extension = variant.slice(variant.lastIndexOf('.') + 1);
  const type = CONTENT_TYPES[extension];
  if (!type) throw new Error(`Unknown variant extension: ${extension}`);
  return type;
}

/** True when the Accept header lists image/avif with a non-zero quality. `*\/*` does not count. */
function acceptsAvif(accept: string | undefined): boolean {
  if (!accept) return false;
  return accept.split(',').some((range) => {
    const [type, ...params] = range.split(';').map((part) => part.trim().toLowerCase());
    if (type !== 'image/avif') return false;
    const q = params.find((param) => param.startsWith('q='));
    return q === undefined || Number(q.slice(2)) > 0;
  });
}

const WIDTH_SIZES = new Map<string, number>(MEDIA_WIDTHS.map((width) => [`w${width}`, width]));

/**
 * The public variant to serve for a `/media/.../:size` request: `w480`/`w960`/`w1600` as AVIF when
 * the browser lists it in Accept, otherwise WebP; `og.jpg` as itself. Null for any other size.
 */
export function publicVariantFor(size: string, accept: string | undefined): string | null {
  if (size === OG_VARIANT) return OG_VARIANT;
  if (!WIDTH_SIZES.has(size)) return null;
  return `${size}.${acceptsAvif(accept) ? 'avif' : 'webp'}`;
}

/** True when the variant served for `size` depends on Accept (callers send `Vary: Accept`). */
export function variesByAccept(size: string): boolean {
  return WIDTH_SIZES.has(size);
}

/** The variant that a private picture of this kind is stored as. */
export function privateImageVariant(kind: FileKind): string {
  return kind === 'PAYMENT_QR' ? QR_VARIANT : PRIVATE_IMAGE_VARIANT;
}

function allowedTypes(kind: FileKind): readonly string[] {
  return PDF_KINDS.includes(kind) ? [...IMAGE_TYPES, PDF_TYPE] : IMAGE_TYPES;
}

function unsupported(kind: FileKind): DomainError {
  const message = PDF_KINDS.includes(kind) ? UPLOAD_MESSAGES.imageOrPdf : UPLOAD_MESSAGES.imageOnly;
  return new DomainError('UNSUPPORTED_FILE_TYPE', message, { fields: { file: message } });
}

/** Options for every decode: refuse bombs, read the first frame only, stop on real errors. */
const DECODE = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', pages: 1 } as const;

interface Picture {
  width: number;
  height: number;
}

interface Variant {
  name: string;
  data: Buffer;
}

/** Reads the header: refuses too many pixels and anything sharp cannot open. Upright size. */
async function inspectPicture(kind: FileKind, data: Buffer): Promise<Picture> {
  let metadata;
  try {
    // Reads the header only. Without sharp's own pixel limit, so that a picture over it gets the
    // same answer as any other picture that is too large.
    metadata = await sharp(data, { failOn: 'error', limitInputPixels: false }).metadata();
  } catch (error) {
    throw new DomainError('UNSUPPORTED_FILE_TYPE', UPLOAD_MESSAGES.unreadable, { cause: error });
  }
  const { width, height } = metadata.autoOrient;
  if (!width || !height) throw unsupported(kind);
  if (Math.max(width, height) > MAX_INPUT_SIDE || width * height > MAX_INPUT_PIXELS) {
    throw new DomainError('FILE_TOO_LARGE', UPLOAD_MESSAGES.tooManyPixels);
  }
  return { width, height };
}

/** The picture every variant is made from: raw sRGB pixels, upright, at most WORKING_PIXELS. */
interface WorkingPicture {
  data: Buffer;
  info: OutputInfo;
  /** Upright size of the upload itself, so variant heights are not rounded twice. */
  original: Picture;
}

/**
 * Decodes the upload once, upright and scaled down to WORKING_PIXELS. Metadata is not kept (sharp
 * drops it unless asked to keep it, and raw pixels have no place for it).
 */
async function decodeUpright(data: Buffer, original: Picture): Promise<WorkingPicture> {
  const scale = Math.min(1, Math.sqrt(WORKING_PIXELS / (original.width * original.height)));
  const pipeline = sharp(data, DECODE).autoOrient();
  if (scale < 1) {
    pipeline.resize({
      width: Math.max(1, Math.round(original.width * scale)),
      height: Math.max(1, Math.round(original.height * scale)),
      fit: 'fill',
    });
  }
  const decoded = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { ...decoded, original };
}

function encodeVariant({ data, info, original }: WorkingPicture, variant: string): Promise<Buffer> {
  const { width, height, channels } = info;
  const picture: Sharp = sharp(data, { raw: { width, height, channels } });
  if (variant === OG_VARIANT) {
    // Filling the frame scales the whole picture first: a line of 16383×1 to 10 million × 630.
    // Beyond MAX_OG_STRETCH frames in length, only the middle takes part.
    const frame = OG_IMAGE.width / OG_IMAGE.height;
    const middle = {
      width: Math.min(width, Math.ceil(height * frame * MAX_OG_STRETCH)),
      height: Math.min(height, Math.ceil((width / frame) * MAX_OG_STRETCH)),
    };
    return picture
      .extract({
        left: Math.floor((width - middle.width) / 2),
        top: Math.floor((height - middle.height) / 2),
        ...middle,
      })
      .resize({ ...OG_IMAGE, fit: 'cover', position: sharp.strategy.attention })
      .flatten({ background: '#ffffff' })
      .jpeg(ENCODE.jpeg)
      .toBuffer();
  }
  if (variant === QR_VARIANT) {
    return picture
      .resize({ width: QR_MAX_SIDE, height: QR_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png({ compressionLevel: 9 })
      .toBuffer();
  }
  const match = /^w(\d+)\.(avif|webp)$/.exec(variant);
  if (!match) throw new Error(`Unknown variant: ${variant}`);
  const targetWidth = Math.min(Number(match[1]), width); // never enlarged
  const resized = picture.resize({
    width: targetWidth,
    height: Math.max(1, Math.round((original.height * targetWidth) / original.width)),
    fit: 'fill',
  });
  return match[2] === 'avif'
    ? resized.avif(ENCODE.avif).toBuffer()
    : resized.webp(ENCODE.webp).toBuffer();
}

async function encodeVariants(
  data: Buffer,
  original: Picture,
  names: readonly string[],
): Promise<Variant[]> {
  try {
    const picture = await decodeUpright(data, original);
    const variants: Variant[] = [];
    for (let start = 0; start < names.length; start += ENCODE_CONCURRENCY) {
      const batch = names.slice(start, start + ENCODE_CONCURRENCY);
      variants.push(
        ...(await Promise.all(
          batch.map(async (name) => ({ name, data: await encodeVariant(picture, name) })),
        )),
      );
    }
    return variants;
  } catch (error) {
    // The header was fine but the pixel data is not (truncated or corrupt).
    throw new DomainError('UNSUPPORTED_FILE_TYPE', UPLOAD_MESSAGES.unreadable, { cause: error });
  }
}

/**
 * What can be told about an upload without decoding it: its size and type, which it returns.
 * Throws 400 VALIDATION (empty), 413 FILE_TOO_LARGE or 415 UNSUPPORTED_FILE_TYPE.
 */
export async function checkUpload({ kind, data }: UploadInput): Promise<string> {
  if (data.length === 0) {
    throw new DomainError('VALIDATION', UPLOAD_MESSAGES.empty, {
      fields: { file: UPLOAD_MESSAGES.empty },
    });
  }
  if (data.length > MAX_UPLOAD_BYTES) {
    throw new DomainError('FILE_TOO_LARGE', UPLOAD_MESSAGES.tooLarge, {
      fields: { file: UPLOAD_MESSAGES.tooLarge },
    });
  }
  const detected = await fileTypeFromBuffer(data);
  if (!detected || !allowedTypes(kind).includes(detected.mime)) throw unsupported(kind);
  return detected.mime;
}

/**
 * Checks an upload, makes its variants and writes them to storage. Throws DomainError:
 * 400 VALIDATION (empty), 413 FILE_TOO_LARGE (over 5 MiB, AC-22, or too many pixels),
 * 415 UNSUPPORTED_FILE_TYPE (type not allowed for the kind, or not a readable picture) or
 * 503 SERVER_BUSY (too many pictures waiting; try again after `retryAfter`).
 * If writing fails part way, whatever was written is removed again.
 */
export async function storeUpload(
  storage: StorageDriver,
  input: UploadInput,
): Promise<StoredUpload> {
  const { kind, data } = input;
  const mime = await checkUpload(input);

  let picture: Picture | null = null;
  let variants: Variant[];
  if (mime === PDF_TYPE) {
    variants = [{ name: PDF_VARIANT, data }];
  } else {
    const names = isPublicKind(kind) ? PUBLIC_VARIANTS : [privateImageVariant(kind)];
    ({ picture, variants } = await processPicture(async () => {
      const size = await inspectPicture(kind, data);
      return { picture: size, variants: await encodeVariants(data, size, names) };
    }));
  }

  const id = randomUUID();
  const storageKey = storageKeyFor(kind, id);
  try {
    await Promise.all(
      variants.map((variant) => storage.put(variantKey(storageKey, variant.name), variant.data)),
    );
  } catch (error) {
    await deleteStoredUpload(storage, storageKey);
    throw error;
  }

  return {
    id,
    kind,
    storageKey,
    mime,
    sizeBytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
    width: picture?.width ?? null,
    height: picture?.height ?? null,
    variants: variants.map((variant) => variant.name),
  };
}

/** Removes every stored variant of an upload (R13). Already gone is fine. */
export async function deleteStoredUpload(
  storage: StorageDriver,
  storageKey: string,
): Promise<void> {
  await storage.deletePrefix(storageKey);
}
