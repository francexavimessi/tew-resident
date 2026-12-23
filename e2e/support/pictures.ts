/**
 * Pictures for the upload specs, drawn by the browser when they are needed: the repository holds no
 * binary files.
 */
import type { Page } from '@playwright/test';

export interface TestFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** The camera make in the EXIF of photoWithGps(). */
export const CAMERA_MARKER = 'E2E-SECRET-CAMERA';

/** A JPEG of one colour with its label on it, so that pictures are told apart in a screenshot. */
export async function drawJpeg(page: Page, name: string, colour: string): Promise<TestFile> {
  const base64 = await page.evaluate(
    ([text, fill]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 900;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d canvas');
      context.fillStyle = fill;
      context.fillRect(0, 0, 1200, 900);
      context.fillStyle = 'white';
      context.font = '160px sans-serif';
      context.fillText(text, 80, 500);
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1] ?? '';
    },
    [name.replace(/\.\w+$/, ''), colour] as const,
  );
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

/** Puts a segment right after the start-of-image marker of a JPEG. */
function withSegments(jpeg: Buffer, segments: Buffer[]): Buffer {
  return Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)]);
}

/** One IFD entry (little-endian): tag, type, count and the value or its offset. */
function entry(tag: number, type: number, count: number, value: number | string): Buffer {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt16LE(tag, 0);
  bytes.writeUInt16LE(type, 2);
  bytes.writeUInt32LE(count, 4);
  if (typeof value === 'string') bytes.write(value, 8, 'latin1');
  else bytes.writeUInt32LE(value, 8);
  return bytes;
}

const directory = (entries: Buffer[]) => {
  const count = Buffer.alloc(2);
  count.writeUInt16LE(entries.length);
  return Buffer.concat([count, ...entries, Buffer.alloc(4)]);
};

/** Degrees, minutes and seconds as three EXIF rationals. */
const degrees = (values: [number, number, number]) => {
  const bytes = Buffer.alloc(24);
  values.forEach((value, index) => {
    bytes.writeUInt32LE(value, index * 8);
    bytes.writeUInt32LE(1, index * 8 + 4);
  });
  return bytes;
};

const ASCII = 2;
const LONG = 4;
const RATIONAL = 5;

/** The same picture as a phone would save it: with the camera and the place in its EXIF. */
export function withGps(file: TestFile): TestFile {
  const make = Buffer.from(`${CAMERA_MARKER}\0`, 'latin1');
  // Offsets count from the start of the TIFF header (8 bytes).
  const makeAt = 8 + 2 + 2 * 12 + 4;
  const gpsAt = makeAt + make.length;
  const latitudeAt = gpsAt + 2 + 4 * 12 + 4;
  const tiff = Buffer.concat([
    Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]),
    directory([entry(0x010f, ASCII, make.length, makeAt), entry(0x8825, LONG, 1, gpsAt)]),
    make,
    directory([
      entry(1, ASCII, 2, 'N'),
      entry(2, RATIONAL, 3, latitudeAt),
      entry(3, ASCII, 2, 'E'),
      entry(4, RATIONAL, 3, latitudeAt + 24),
    ]),
    degrees([13, 45, 0]),
    degrees([100, 30, 0]),
  ]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(body.length + 2, 2);
  return { ...file, buffer: withSegments(file.buffer, [header, body]) };
}

/** The same picture made exactly `size` bytes long, with JPEG comments that say nothing. */
export function paddedTo(file: TestFile, size: number): TestFile {
  const largest = 65_537;
  const segments: Buffer[] = [];
  for (let left = size - file.buffer.length; left > 0;) {
    // A segment has at least 4 bytes, so never leave fewer than that.
    const length = left <= largest ? left : Math.min(largest, left - 4);
    const segment = Buffer.alloc(length);
    segment.writeUInt16BE(0xfffe, 0);
    segment.writeUInt16BE(length - 2, 2);
    segments.push(segment);
    left -= length;
  }
  return { ...file, buffer: withSegments(file.buffer, segments) };
}

/** The first bytes of an iPhone photo; the content after them does not matter. */
export const heicFile = (name: string): TestFile => ({
  name,
  mimeType: 'image/heic',
  buffer: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(200)]),
});
