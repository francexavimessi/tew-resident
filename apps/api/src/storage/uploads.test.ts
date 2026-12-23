import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';

import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  exeRenamedAsJpg,
  FIXTURE_HEIGHT,
  FIXTURE_WIDTH,
  hasGpsExif,
  jpeg,
  jpegOfSize,
  jpegRotated,
  jpegWithGps,
  METADATA_MARKER,
  pdf,
  png,
  svg,
  webp,
} from '../../test/fixtures/files';
import { QR_TEXT, qrPng, scanQr } from '../../test/fixtures/files/qr';
import { MAX_UPLOAD_BYTES } from '../db/schema/files';
import { DomainError } from '../http/errors';
import type { StorageDriver } from './driver';
import { createLocalStorageDriver } from './local-driver';
import {
  contentTypeOf,
  deleteStoredUpload,
  MAX_INPUT_PIXELS,
  MAX_INPUT_SIDE,
  PDF_VARIANT,
  PRIVATE_IMAGE_VARIANT,
  PUBLIC_VARIANTS,
  publicVariantFor,
  QR_VARIANT,
  storeUpload,
  type StoredUpload,
  variantKey,
} from './uploads';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let root: string;
let storage: StorageDriver;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-uploads-test-'));
  storage = createLocalStorageDriver(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Every file under the storage root, as `/`-separated paths relative to it. */
async function storedPaths(): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .map((relative) => relative.split(path.sep).join('/'))
    .sort();
}

async function readVariant(upload: StoredUpload, variant: string): Promise<Buffer> {
  return readFile(path.join(root, ...variantKey(upload.storageKey, variant).split('/')));
}

/** A small PNG whose header claims another size; its pixel data does not match. */
async function pngClaiming(width: number, height: number): Promise<Buffer> {
  const data = await png();
  // Signature (8 bytes), then the IHDR chunk: length, type, width, height, 5 more bytes, CRC.
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  data.writeUInt32BE(crc32(data.subarray(12, 29)), 29);
  return data;
}

async function rejection(action: Promise<unknown>): Promise<DomainError> {
  try {
    await action;
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }
  throw new Error('expected the upload to be rejected');
}

// Encoding every AVIF and WebP variant is CPU-bound: about 3 s alone, longer on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe('storeUpload: what is accepted (AC-22, R6)', () => {
  it('rejects an executable renamed to .jpg with 415, judging by its bytes only', async () => {
    const error = await rejection(
      storeUpload(storage, { kind: 'ROOM_PHOTO', data: exeRenamedAsJpg() }),
    );
    expect(error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(error.status).toBe(415);
    expect(await storedPaths()).toEqual([]);
  });

  it.each(['ROOM_PHOTO', 'PAYMENT_SLIP'] as const)('rejects SVG as %s with 415', async (kind) => {
    const error = await rejection(storeUpload(storage, { kind, data: svg() }));
    expect(error.status).toBe(415);
  });

  it('rejects a file whose magic bytes say JPEG but whose content is not a picture', async () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)]);
    const error = await rejection(storeUpload(storage, { kind: 'ROOM_PHOTO', data: broken }));
    expect(error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await storedPaths()).toEqual([]);
  });

  it('rejects an empty file with 400', async () => {
    const error = await rejection(
      storeUpload(storage, { kind: 'ROOM_PHOTO', data: Buffer.alloc(0) }),
    );
    expect(error.code).toBe('VALIDATION');
    expect(error.status).toBe(400);
  });

  it(`accepts a file of exactly ${MAX_UPLOAD_BYTES} bytes`, async () => {
    const data = await jpegOfSize(MAX_UPLOAD_BYTES);
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data });
    expect(upload.sizeBytes).toBe(MAX_UPLOAD_BYTES);
  });

  it(`rejects ${MAX_UPLOAD_BYTES + 1} bytes with 413 and stores nothing`, async () => {
    const data = await jpegOfSize(MAX_UPLOAD_BYTES + 1);
    const error = await rejection(storeUpload(storage, { kind: 'ROOM_PHOTO', data }));
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(error.status).toBe(413);
    expect(await storedPaths()).toEqual([]);
  });

  it('rejects a picture with more pixels than the limit (decompression bomb) with 413', async () => {
    const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 1;
    const data = await sharp({
      create: { width: side, height: side, channels: 3, background: '#ffffff' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(data.length).toBeLessThan(MAX_UPLOAD_BYTES);
    const error = await rejection(storeUpload(storage, { kind: 'ROOM_PHOTO', data }));
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(await storedPaths()).toEqual([]);
  });

  it.each([
    ['one pixel wide', 1, MAX_INPUT_SIDE + 1],
    ['one pixel high', MAX_INPUT_SIDE + 1, 1],
    ['over the size sharp itself refuses', 20_000, 20_000],
    ['a long line of 40 MP', 1, 40_000_000],
  ])('rejects a side over the limit with 413, from the header alone: %s', async (_, w, h) => {
    const data = await pngClaiming(w, h);
    const error = await rejection(storeUpload(storage, { kind: 'ROOM_PHOTO', data }));
    expect(error).toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });
    expect(await storedPaths()).toEqual([]);
  });

  it.each(['ROOM_PHOTO', 'DORM_IMAGE', 'MAINTENANCE_PHOTO'] as const)(
    'rejects a PDF as %s with 415',
    async (kind) => {
      const error = await rejection(storeUpload(storage, { kind, data: pdf() }));
      expect(error.code).toBe('UNSUPPORTED_FILE_TYPE');
    },
  );

  it.each(['PAYMENT_SLIP', 'DEPOSIT_SLIP'] as const)(
    'keeps a PDF %s byte for byte, without dimensions',
    async (kind) => {
      const data = pdf();
      const upload = await storeUpload(storage, { kind, data });
      expect(upload).toMatchObject({ mime: 'application/pdf', width: null, height: null });
      expect(upload.variants).toEqual([PDF_VARIANT]);
      expect((await readVariant(upload, PDF_VARIANT)).equals(data)).toBe(true);
    },
  );

  it.each([
    ['JPEG', 'image/jpeg', jpeg],
    ['PNG', 'image/png', png],
    ['WebP', 'image/webp', webp],
  ] as const)('accepts %s and records the type found in its bytes', async (_name, mime, make) => {
    const data = await make();
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data });
    expect(upload.mime).toBe(mime);
  });
});

describe('storeUpload: stored record', () => {
  it('builds the id and storage key on the server and hashes the upload as received', async () => {
    const data = await jpeg();
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data });

    expect(upload.id).toMatch(UUID);
    expect(upload.storageKey).toBe(`room_photo/${upload.id.slice(0, 2)}/${upload.id}`);
    expect(upload.kind).toBe('ROOM_PHOTO');
    expect(upload.sizeBytes).toBe(data.length);
    expect(upload.sha256).toBe(createHash('sha256').update(data).digest('hex'));
    expect(upload).toMatchObject({ width: FIXTURE_WIDTH, height: FIXTURE_HEIGHT });
  });

  it('gives every upload its own key', async () => {
    const data = await jpeg({ width: 600, height: 400 });
    const first = await storeUpload(storage, { kind: 'DORM_IMAGE', data });
    const second = await storeUpload(storage, { kind: 'DORM_IMAGE', data });
    expect(first.storageKey).not.toBe(second.storageKey);
  });
});

describe('variants (AC-37, AC-40, AC-43, R13)', () => {
  it('stores only the public variants, never the original', async () => {
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data: await jpeg() });

    expect(upload.variants).toEqual([...PUBLIC_VARIANTS]);
    expect(upload.variants).toEqual([
      'w480.avif',
      'w480.webp',
      'w960.avif',
      'w960.webp',
      'w1600.avif',
      'w1600.webp',
      'og.jpg',
    ]);
    expect(await storedPaths()).toEqual(
      upload.variants.map((variant) => variantKey(upload.storageKey, variant)).sort(),
    );
  });

  it('encodes each width as AVIF and WebP at the width in its name', async () => {
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data: await jpeg() });

    for (const width of [480, 960, 1600]) {
      const height = Math.round((FIXTURE_HEIGHT * width) / FIXTURE_WIDTH);

      const avif = await sharp(await readVariant(upload, `w${width}.avif`)).metadata();
      expect(avif).toMatchObject({ format: 'heif', compression: 'av1', width, height });

      const webpMeta = await sharp(await readVariant(upload, `w${width}.webp`)).metadata();
      expect(webpMeta).toMatchObject({ format: 'webp', width, height });
    }
  });

  it('makes og.jpg a 1200×630 JPEG (AC-43)', async () => {
    const upload = await storeUpload(storage, { kind: 'DORM_IMAGE', data: await jpeg() });
    const og = await sharp(await readVariant(upload, 'og.jpg')).metadata();
    expect(og).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  });

  it('does not enlarge a narrow picture, but og.jpg is always 1200×630', async () => {
    const upload = await storeUpload(storage, {
      kind: 'ROOM_PHOTO',
      data: await png({ width: 1200, height: 900 }),
    });
    expect((await sharp(await readVariant(upload, 'w1600.webp')).metadata()).width).toBe(1200);
    expect((await sharp(await readVariant(upload, 'w480.webp')).metadata()).width).toBe(480);
    const og = await sharp(await readVariant(upload, 'og.jpg')).metadata();
    expect(og).toMatchObject({ width: 1200, height: 630, hasAlpha: false });
  });

  it('turns the picture upright by its EXIF orientation', async () => {
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data: await jpegRotated() });

    // Stored as 2000×1500 with "rotate 90°": displayed, and therefore recorded, as 1500×2000.
    expect(upload).toMatchObject({ width: FIXTURE_HEIGHT, height: FIXTURE_WIDTH });
    const w480 = await sharp(await readVariant(upload, 'w480.webp')).metadata();
    expect(w480).toMatchObject({ width: 480, height: 640 });
    expect(w480.orientation).toBeUndefined();
  });

  it.each(['DEPOSIT_SLIP', 'PAYMENT_SLIP', 'MAINTENANCE_PHOTO'] as const)(
    'stores a private %s picture as w1600.webp only',
    async (kind) => {
      const upload = await storeUpload(storage, { kind, data: await jpeg() });
      expect(upload.variants).toEqual([PRIVATE_IMAGE_VARIANT]);
      expect(await storedPaths()).toEqual([variantKey(upload.storageKey, PRIVATE_IMAGE_VARIANT)]);
      const meta = await sharp(await readVariant(upload, PRIVATE_IMAGE_VARIANT)).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 1600 });
    },
  );
});

describe('PAYMENT_QR (AC-44)', () => {
  const store = async (data: Buffer) => {
    const upload = await storeUpload(storage, { kind: 'PAYMENT_QR', data });
    expect(upload.variants).toEqual([QR_VARIANT]);
    expect(await storedPaths()).toEqual([variantKey(upload.storageKey, QR_VARIANT)]);
    return readVariant(upload, QR_VARIANT);
  };
  const pixels = (data: Buffer) => sharp(data).toColourspace('srgb').raw().toBuffer();

  it('is kept as PNG without losing a pixel', async () => {
    const original = await qrPng();
    const stored = await store(original);
    expect((await sharp(stored).metadata()).format).toBe('png');
    expect((await pixels(stored)).equals(await pixels(original))).toBe(true);
  });

  it('is made at most 1024 px on its longer side, and can still be scanned', async () => {
    const stored = await store(await qrPng({ pixelsPerModule: 90 }));
    expect(await sharp(stored).metadata()).toMatchObject({ width: 1024, height: 1024 });
    expect(await scanQr(stored)).toBe(QR_TEXT);
  });

  it('keeps a poster around the QR whole', async () => {
    const poster = await png({ width: 1500, height: 3000 });
    expect(await sharp(await store(poster)).metadata()).toMatchObject({ width: 512, height: 1024 });
  });
});

describe('large pictures (memory, B4)', () => {
  /** A flat PNG is tiny as a file but as large as any other once decoded. */
  const flatPng = (width: number, height: number, orientation?: number) => {
    const picture = sharp({ create: { width, height, channels: 3, background: '#88aacc' } }).png();
    return (orientation ? picture.withMetadata({ orientation }) : picture).toBuffer();
  };
  const sizeOf = async (upload: StoredUpload, variant: string) => {
    const { width, height } = await sharp(await readVariant(upload, variant)).metadata();
    return [width, height];
  };

  it('limits input to 40 MP', () => {
    expect(MAX_INPUT_PIXELS).toBe(40_000_000);
  });

  it('processes a picture just under the limit with the right variant sizes', async () => {
    const upload = await storeUpload(storage, {
      kind: 'ROOM_PHOTO',
      data: await flatPng(7300, 5470),
    });
    expect(upload).toMatchObject({ width: 7300, height: 5470 });
    expect(await sizeOf(upload, 'w480.webp')).toEqual([480, 360]);
    expect(await sizeOf(upload, 'w960.avif')).toEqual([960, 719]);
    expect(await sizeOf(upload, 'w1600.avif')).toEqual([1600, 1199]);
    expect(await sizeOf(upload, 'w1600.webp')).toEqual([1600, 1199]);
    expect(await sizeOf(upload, 'og.jpg')).toEqual([1200, 630]);
  });

  it('turns a large picture upright first', async () => {
    const upload = await storeUpload(storage, {
      kind: 'ROOM_PHOTO',
      data: await flatPng(7300, 5470, 6),
    });
    expect(upload).toMatchObject({ width: 5470, height: 7300 });
    expect(await sizeOf(upload, 'w1600.webp')).toEqual([1600, 2135]);
  });

  it('keeps the full width of tall pictures (portrait photos, long slip screenshots)', async () => {
    const portrait = await storeUpload(storage, {
      kind: 'MAINTENANCE_PHOTO',
      data: await flatPng(4500, 8000),
    });
    expect(await sizeOf(portrait, PRIVATE_IMAGE_VARIANT)).toEqual([1600, 2844]);
    const screenshot = await storeUpload(storage, {
      kind: 'PAYMENT_SLIP',
      data: await flatPng(1080, 5000),
    });
    expect(await sizeOf(screenshot, PRIVATE_IMAGE_VARIANT)).toEqual([1080, 5000]);
  });
});

describe('extreme shapes', () => {
  // Filling 1200×630 from a one pixel line would mean resizing it to millions of pixels first.
  it.each([
    [MAX_INPUT_SIDE, 1],
    [1, MAX_INPUT_SIDE],
  ])('makes every variant of a %i×%i picture without enlarging it first', async (width, height) => {
    const data = await sharp({ create: { width, height, channels: 3, background: '#88aacc' } })
      .png()
      .toBuffer();
    const upload = await storeUpload(storage, { kind: 'ROOM_PHOTO', data });
    expect(upload).toMatchObject({ width, height, variants: [...PUBLIC_VARIANTS] });
    const og = await sharp(await readVariant(upload, 'og.jpg')).metadata();
    expect(og).toMatchObject({ width: 1200, height: 630 });
  });
});

describe('metadata is removed (AC-40, R13)', () => {
  it.each(['ROOM_PHOTO', 'PAYMENT_SLIP'] as const)(
    'strips EXIF (including GPS) and XMP from every %s variant',
    async (kind) => {
      const data = await jpegWithGps();
      const input = await sharp(data).metadata();
      expect(hasGpsExif(input.exif)).toBe(true);
      expect(input.xmp).toBeDefined();

      const upload = await storeUpload(storage, { kind, data });

      for (const variant of upload.variants) {
        const bytes = await readVariant(upload, variant);
        const meta = await sharp(bytes).metadata();
        expect(meta.exif, variant).toBeUndefined();
        expect(meta.xmp, variant).toBeUndefined();
        expect(meta.iptc, variant).toBeUndefined();
        expect(bytes.includes(METADATA_MARKER), variant).toBe(false);
      }
    },
  );
});

describe('deleteStoredUpload (R13)', () => {
  it('removes every variant and leaves other uploads alone', async () => {
    const kept = await storeUpload(storage, { kind: 'ROOM_PHOTO', data: await jpeg() });
    const removed = await storeUpload(storage, { kind: 'ROOM_PHOTO', data: await jpeg() });
    const slip = await storeUpload(storage, { kind: 'PAYMENT_SLIP', data: pdf() });

    await deleteStoredUpload(storage, removed.storageKey);
    await deleteStoredUpload(storage, slip.storageKey);

    expect(await storedPaths()).toEqual(
      kept.variants.map((variant) => variantKey(kept.storageKey, variant)).sort(),
    );
  });

  it('leaves no file behind once the last upload is deleted', async () => {
    const upload = await storeUpload(storage, { kind: 'DORM_IMAGE', data: await jpeg() });
    await deleteStoredUpload(storage, upload.storageKey);
    expect(await storedPaths()).toEqual([]);
  });

  it('does nothing for a key that is already gone', async () => {
    await expect(
      deleteStoredUpload(storage, 'room_photo/ab/0b0e7d8c-1d61-4a43-9a4b-3d1f0a6a7a10'),
    ).resolves.toBeUndefined();
  });
});

describe('contentTypeOf', () => {
  it.each([
    ['w480.avif', 'image/avif'],
    ['w960.webp', 'image/webp'],
    ['og.jpg', 'image/jpeg'],
    ['file.pdf', 'application/pdf'],
  ])('%s → %s', (variant, type) => {
    expect(contentTypeOf(variant)).toBe(type);
  });
});

describe('publicVariantFor (format by Accept)', () => {
  it.each([
    ['w480', 'image/avif,image/webp,image/apng,*/*;q=0.8', 'w480.avif'],
    ['w960', 'image/webp,*/*', 'w960.webp'],
    ['w1600', undefined, 'w1600.webp'],
    ['w480', '*/*', 'w480.webp'],
    ['w480', 'image/*', 'w480.webp'],
    ['w480', 'image/avif;q=0, image/webp', 'w480.webp'],
    ['w480', 'image/avif;q=0.0', 'w480.webp'],
    ['w480', 'IMAGE/AVIF', 'w480.avif'],
    ['w480', 'image/avif ; q=0.5', 'w480.avif'],
    ['og.jpg', 'image/avif,image/webp', 'og.jpg'],
  ])('%s with Accept %j → %s', (size, accept, variant) => {
    expect(publicVariantFor(size, accept)).toBe(variant);
  });

  it.each([
    'w9999',
    'w480.webp',
    'w480.avif',
    'og',
    'og.png',
    'original',
    'file.pdf',
    '',
    '__proto__',
  ])('unknown size %j → null', (size) => {
    expect(publicVariantFor(size, 'image/avif')).toBeNull();
  });
});
