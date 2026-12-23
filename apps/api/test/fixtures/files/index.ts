import sharp from 'sharp';

/**
 * Upload fixtures (T3), built in code so the repo holds no binary files and each fixture says what
 * it is. Unit tests (src/**) and integration tests (test/**) both import them.
 *
 * Pictures are 2000×1500 by default: wider than the largest variant (w1600), so every variant
 * width can be checked. They are blurred noise rather than a flat colour, so encoders do real work
 * and sizes look like photos.
 */

export const FIXTURE_WIDTH = 2000;
export const FIXTURE_HEIGHT = 1500;

/** Text the EXIF/XMP of `jpegWithGps()` carries. No processed variant may contain it. */
export const METADATA_MARKER = 'tew-fixture-camera';

interface PictureOptions {
  width?: number;
  height?: number;
}

function photo({ width = FIXTURE_WIDTH, height = FIXTURE_HEIGHT }: PictureOptions = {}) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#88aacc',
      noise: { type: 'gaussian', mean: 128, sigma: 30 },
    },
  }).blur(2);
}

/** A plain JPEG photo without metadata. */
export function jpeg(options?: PictureOptions): Promise<Buffer> {
  return photo(options).jpeg({ quality: 80 }).toBuffer();
}

/**
 * A JPEG straight from a "phone": EXIF with camera make and a GPS position (Bangkok), XMP with
 * the same marker. `hasGpsExif` confirms the GPS block is really there.
 */
export function jpegWithGps(options?: PictureOptions): Promise<Buffer> {
  return photo(options)
    .jpeg({ quality: 80 })
    .withExif({
      IFD0: { Make: METADATA_MARKER, Model: 'GPS test', ImageDescription: METADATA_MARKER },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '13/1 45/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '100/1 30/1 0/1',
      },
    })
    .withXmp(
      `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
        `<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="${METADATA_MARKER}"/>` +
        `</rdf:RDF></x:xmpmeta>`,
    )
    .toBuffer();
}

/**
 * A JPEG stored landscape (`width`×`height` pixels) with EXIF Orientation 6 ("rotate 90° clockwise
 * to display"), so it displays portrait.
 */
export function jpegRotated(options?: PictureOptions): Promise<Buffer> {
  return photo(options).jpeg({ quality: 80 }).withMetadata({ orientation: 6 }).toBuffer();
}

/** A PNG with an alpha channel (transparent corner), like a logo. */
export function png({ width = 1200, height = 900 }: PictureOptions = {}): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="${width / 4}" y="${height / 4}" width="${width / 2}" height="${height / 2}" fill="#0B6FBF"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export function webp(options?: PictureOptions): Promise<Buffer> {
  return photo(options).webp({ quality: 80 }).toBuffer();
}

/** A minimal one-page PDF (a bank slip, for example). */
export function pdf(): Buffer {
  return Buffer.from(
    [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
      'trailer << /Root 1 0 R >>',
      '%%EOF',
      '',
    ].join('\n'),
    'latin1',
  );
}

/**
 * A Windows executable (MZ header and PE signature), as a client would send it renamed to
 * `photo.jpg` with `Content-Type: image/jpeg`. The upload service never sees the name or the
 * declared type, only these bytes.
 */
export function exeRenamedAsJpg(): Buffer {
  const exe = Buffer.alloc(1024);
  exe.write('MZ', 0, 'latin1');
  exe.writeUInt32LE(0x80, 0x3c);
  exe.write('PE\0\0', 0x80, 'latin1');
  return exe;
}

/** SVG can carry script, so it is never accepted, even for pictures. */
export function svg(): Buffer {
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
  );
}

const MAX_SEGMENT = 2 + 65_535; // marker + the largest length field

/**
 * A valid JPEG of exactly `bytes` bytes: `jpeg()` with COM (comment) segments inserted after the
 * start-of-image marker. For the upload size limit (AC-22).
 */
export async function jpegOfSize(bytes: number): Promise<Buffer> {
  const base = await jpeg();
  let padding = bytes - base.length;
  if (padding < 4) throw new Error(`jpegOfSize: ${bytes} bytes is smaller than the base JPEG`);

  const segments: Buffer[] = [];
  while (padding > 0) {
    let size = Math.min(padding, MAX_SEGMENT);
    // A COM segment is at least 4 bytes (marker + length); never leave 1 to 3 bytes over.
    if (padding - size > 0 && padding - size < 4) size -= 4;
    const segment = Buffer.alloc(size, 0x20);
    segment[0] = 0xff;
    segment[1] = 0xfe;
    segment.writeUInt16BE(size - 2, 2);
    segments.push(segment);
    padding -= size;
  }

  const result = Buffer.concat([base.subarray(0, 2), ...segments, base.subarray(2)]);
  if (result.length !== bytes) throw new Error('jpegOfSize: wrong length');
  return result;
}

/** True when `exif` (from sharp's metadata) holds a GPS IFD pointer (tag 0x8825). */
export function hasGpsExif(exif: Buffer | undefined): boolean {
  if (!exif) return false;
  return exif.includes(Buffer.from([0x88, 0x25])) || exif.includes(Buffer.from([0x25, 0x88]));
}
