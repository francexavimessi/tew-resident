import { createRequire } from 'node:module';

import type jsQR from 'jsqr';
import sharp from 'sharp';

import { METADATA_MARKER } from './index';

/** What the test QR says: the shape of a PromptPay payload, with a number made of zeros. */
export const QR_TEXT = '00020101021129370016A000000677010111011300660000000005802TH530376463046197';

/** The 29×29 modules of QR_TEXT (error correction M), one hex number per row, 1 = black. */
const MODULES = [
  ...['1fdfea7f', '1048b041', '17565d5d', '1745d25d', '1743ce5d', '10528241', '1fd5557f'],
  ...['000e4200', '146cce25', '011a7194', '0545adfb', '18980200', '11cbdfd1', '1ca09009'],
  ...['0f583eef', '10aa831f', '0d5889f7', '01063f20', '1ec1dbfb', '07154808', '1edbfdf7'],
  ...['0011d914', '1fdc3d5b', '1042891e', '17469ff1', '17482000', '17519fbf', '10471266'],
  '1fd029bf',
].map((row) => [...Number.parseInt(row, 16).toString(2).padStart(29, '0')].map(Number));

const QUIET_ZONE = 4;

function qr(pixelsPerModule: number) {
  const side = MODULES.length + 2 * QUIET_ZONE;
  const pixels = Buffer.alloc(side * side, 255);
  MODULES.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) pixels[(y + QUIET_ZONE) * side + x + QUIET_ZONE] = 0;
    }),
  );
  return sharp(pixels, { raw: { width: side, height: side, channels: 1 } })
    .resize({ width: side * pixelsPerModule, kernel: 'nearest' })
    .toColourspace('srgb');
}

/** A QR picture, 37 modules wide with its quiet zone: 370 px by default. */
export function qrPng({ pixelsPerModule = 10 } = {}): Promise<Buffer> {
  return qr(pixelsPerModule).png().toBuffer();
}

/** As saved from a bank's app: black on transparent. */
export async function transparentQrPng(): Promise<Buffer> {
  const alpha = await qr(10).extractChannel(0).negate().raw().toBuffer();
  const side = Math.sqrt(alpha.length);
  return sharp({ create: { width: side, height: side, channels: 3, background: '#000000' } })
    .joinChannel(alpha, { raw: { width: side, height: side, channels: 1 } })
    .png()
    .toBuffer();
}

/** As photographed: a large JPEG with EXIF. */
export function qrJpegWithExif(): Promise<Buffer> {
  return qr(50)
    .jpeg({ quality: 80 })
    .withExif({ IFD0: { Make: METADATA_MARKER, Model: 'QR test' } })
    .toBuffer();
}

// jsqr is CommonJS whose types describe an ES module.
const decode = (createRequire(import.meta.url)('jsqr') as { default: typeof jsQR }).default;

/** What a phone reads from the picture, or null. */
export async function scanQr(picture: Buffer): Promise<string | null> {
  const { data, info } = await sharp(picture)
    .ensureAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return decode(new Uint8ClampedArray(data), info.width, info.height)?.data ?? null;
}
