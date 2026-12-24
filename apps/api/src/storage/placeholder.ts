import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { COLORS } from '@tew-resident/shared/design-tokens';
import sharp, { type OverlayOptions } from 'sharp';

import type { StorageDriver, StoredObject } from './driver';
import { OG_IMAGE, OG_VARIANT } from './uploads';

/**
 * The branded placeholder (plan A3: the last cover fallback, also the og:image fallback): the dorm
 * name and logo on the site's colours, served at `/media/placeholder/:size` in the same sizes and
 * formats as a photo. Pictures are rendered from SVG with sharp and cached in storage under a key
 * made from the profile, so they are rendered again only after the profile changes.
 *
 * Text is drawn with the fonts installed on the machine (fontconfig). The API container must have
 * a Thai font (for example Debian's fonts-thai-tlwg or fonts-noto-core), or Thai shows as boxes.
 */

export const PLACEHOLDER_CACHE_PREFIX = 'cache/placeholder';

/** Bump when the design changes, so every cached picture is rendered again. */
const DESIGN_VERSION = 2;

/** Cards show covers at 4:3, so the width variants are 4:3. */
function dimensionsOf(variant: string): { width: number; height: number } {
  if (variant === OG_VARIANT) return OG_IMAGE;
  const match = /^w(\d+)\.(avif|webp)$/.exec(variant);
  if (!match) throw new Error(`Unknown placeholder variant: ${variant}`);
  const width = Number(match[1]);
  return { width, height: Math.round((width * 3) / 4) };
}

/** What the picture depends on. Any change gives a new cache key. */
export interface PlaceholderVersion {
  dormName: string;
  logoFileId: string | null;
  /** `settings.updated_at`. The name and logo id are in the key too, in case raw SQL skipped it. */
  updatedAt: Date;
}

export function placeholderCacheKey(version: PlaceholderVersion): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        DESIGN_VERSION,
        version.dormName,
        version.logoFileId,
        version.updatedAt.toISOString(),
      ]),
    )
    .digest('hex')
    .slice(0, 32);
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });

function graphemeCount(text: string): number {
  return [...graphemes.segment(text)].length;
}

/** The name without emoji: in one colour with the fonts of the server they are only blots. */
function drawnName(dormName: string): string {
  return dormName
    .replace(
      /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\p{Emoji_Modifier}|\u200D|\uFE0F/gu,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

const words = new Intl.Segmenter('th', { granularity: 'word' });

/** Two lines of about the same length, split between words, or one if there is only one word. */
function inTwoLines(name: string): string[] {
  const parts = [...words.segment(name)].map(({ segment }) => segment);
  let best = [name];
  let longest = Infinity;
  for (let index = 1; index < parts.length; index += 1) {
    const lines = [parts.slice(0, index).join('').trim(), parts.slice(index).join('').trim()];
    const length = Math.max(...lines.map(graphemeCount));
    if (length < longest && !lines.includes('')) [best, longest] = [lines, length];
  }
  return best;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Layout {
  width: number;
  height: number;
  /** Where the logo goes; null draws the building mark there instead. */
  logo: Box | null;
}

/** The area above the name that holds the logo or the building mark. */
function markBox(width: number, height: number, hasName: boolean): Box {
  const boxHeight = Math.round(height * (hasName ? 0.36 : 0.44));
  const boxWidth = Math.round(Math.min(width * 0.5, boxHeight * 2.2));
  const centreY = height * (hasName ? 0.4 : 0.5);
  return {
    x: Math.round((width - boxWidth) / 2),
    y: Math.round(centreY - boxHeight / 2),
    width: boxWidth,
    height: boxHeight,
  };
}

/** A simple building: body, windows and a door, centred in `box`. */
function buildingMark(box: Box): string {
  const size = Math.min(box.width, box.height);
  const x = box.x + (box.width - size) / 2;
  const y = box.y + (box.height - size) / 2;
  const unit = size / 10;
  const windows: string[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      windows.push(
        `<rect x="${x + unit * (2.2 + column * 2.1)}" y="${y + unit * (2.2 + row * 1.9)}" ` +
          `width="${unit * 1.4}" height="${unit * 1.2}" rx="${unit * 0.2}" fill="${COLORS['primary-tint']}"/>`,
      );
    }
  }
  return [
    `<rect x="${x + unit * 1.2}" y="${y + unit * 1.2}" width="${unit * 7.6}" height="${unit * 8.3}" ` +
      `rx="${unit * 0.5}" fill="${COLORS.primary}" opacity="0.85"/>`,
    ...windows,
    `<rect x="${x + unit * 4.3}" y="${y + unit * 7.6}" width="${unit * 1.4}" height="${unit * 1.9}" ` +
      `rx="${unit * 0.2}" fill="${COLORS['primary-tint']}"/>`,
  ].join('');
}

/** The placeholder as SVG. The name is escaped; the logo, if any, is composited later. */
export function placeholderSvg(dormName: string, layout: Layout): string {
  const { width, height } = layout;
  const name = drawnName(dormName);
  const box = layout.logo ?? markBox(width, height, name !== '');

  let text = '';
  if (name !== '') {
    const fitting = (lines: string[]) =>
      (width * 0.84) / (Math.max(...lines.map(graphemeCount)) * 0.62);
    const isLong = fitting([name]) < height * 0.07;
    const lines = isLong ? inTwoLines(name) : [name];
    const fontSize = Math.max(10, Math.min(height * (isLong ? 0.085 : 0.11), fitting(lines)));
    const top = height * (lines.length > 1 ? 0.75 : 0.78);
    text = lines
      .map(
        (line, index) =>
          `<text x="${width / 2}" y="${Math.round(top + index * fontSize * 1.4)}" text-anchor="middle" ` +
          `font-family="IBM Plex Sans Thai, Noto Sans Thai, Sarabun, Thonburi, Tahoma, sans-serif" ` +
          `font-weight="600" font-size="${fontSize.toFixed(1)}" fill="${COLORS['primary-hover']}">` +
          `${escapeXml(line)}</text>`,
      )
      .join('');
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    `<stop offset="0" stop-color="${COLORS.ground}"/><stop offset="1" stop-color="${COLORS['primary-tint']}"/>`,
    '</linearGradient></defs>',
    `<rect width="${width}" height="${height}" fill="url(#bg)"/>`,
    layout.logo ? '' : buildingMark(box),
    text,
    '</svg>',
  ].join('');
}

/** The logo scaled to fit the mark box, or null when it cannot be decoded. */
async function fitLogo(logo: Buffer, box: Box): Promise<OverlayOptions | null> {
  try {
    const { data, info } = await sharp(logo, { failOn: 'error', limitInputPixels: 25_000_000 })
      .resize({ width: box.width, height: box.height, fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      input: data,
      left: box.x + Math.round((box.width - info.width) / 2),
      top: box.y + Math.round((box.height - info.height) / 2),
    };
  } catch {
    return null;
  }
}

export interface PlaceholderProfile {
  dormName: string;
  /** Logo picture (a stored variant), or null. */
  logo: Buffer | null;
}

/** Renders one variant (`w480.avif`, `w960.webp`, `og.jpg`, ...) of the placeholder. */
export async function renderPlaceholder(
  profile: PlaceholderProfile,
  variant: string,
): Promise<Buffer> {
  const { width, height } = dimensionsOf(variant);
  const hasName = drawnName(profile.dormName) !== '';
  const box = markBox(width, height, hasName);
  const logo = profile.logo ? await fitLogo(profile.logo, box) : null;

  const picture = sharp(
    Buffer.from(placeholderSvg(profile.dormName, { width, height, logo: logo ? box : null })),
  ).composite(logo ? [logo] : []);

  if (variant === OG_VARIANT) return picture.flatten().jpeg({ quality: 85 }).toBuffer();
  return variant.endsWith('.avif')
    ? picture.avif({ quality: 60, effort: 4 }).toBuffer()
    : picture.webp({ quality: 85 }).toBuffer();
}

export interface PlaceholderSource {
  version: PlaceholderVersion;
  /** Called only when the picture has to be rendered. */
  loadLogo(): Promise<Buffer | null>;
}

export interface Placeholder {
  /** Strong ETag of this variant of this profile version. */
  etag: string;
  object: StoredObject;
}

/**
 * Removes cached pictures of other profile versions. A request that still renders one of them may
 * be writing it right now; the driver's `put` copes with its directory going away.
 */
async function pruneOtherVersions(storage: StorageDriver, currentKey: string): Promise<void> {
  const keys = await storage.list(PLACEHOLDER_CACHE_PREFIX);
  const versions = new Set(keys.map((key) => key.split('/')[2]));
  for (const version of versions) {
    if (version && version !== currentKey) {
      await storage.deletePrefix(`${PLACEHOLDER_CACHE_PREFIX}/${version}`);
    }
  }
}

/** Renders under way, by object key, so requests that miss the cache together share one. */
const rendering = new WeakMap<StorageDriver, Map<string, Promise<Buffer>>>();

function shareRender(
  storage: StorageDriver,
  objectKey: string,
  render: () => Promise<Buffer>,
): Promise<Buffer> {
  const running = rendering.get(storage) ?? new Map<string, Promise<Buffer>>();
  rendering.set(storage, running);
  const existing = running.get(objectKey);
  if (existing) return existing;
  const started = render().finally(() => running.delete(objectKey));
  running.set(objectKey, started);
  return started;
}

/**
 * One variant of the placeholder for this profile version: from the cache in storage, or rendered
 * and cached (dropping other versions) on a miss.
 */
export async function getPlaceholder(
  storage: StorageDriver,
  source: PlaceholderSource,
  variant: string,
): Promise<Placeholder> {
  const cacheKey = placeholderCacheKey(source.version);
  const objectKey = `${PLACEHOLDER_CACHE_PREFIX}/${cacheKey}/${variant}`;
  const etag = `"${createHash('sha256').update(objectKey).digest('hex').slice(0, 32)}"`;

  const cached = await storage.open(objectKey);
  if (cached) return { etag, object: cached };

  const data = await shareRender(storage, objectKey, async () => {
    const picture = await renderPlaceholder(
      { dormName: source.version.dormName, logo: await source.loadLogo() },
      variant,
    );
    await storage.put(objectKey, picture);
    try {
      await pruneOtherVersions(storage, cacheKey);
    } catch {
      // Only tidying: the picture is ready, and the next render tries again.
    }
    return picture;
  });
  return { etag, object: { size: data.length, stream: Readable.from([data]) } };
}
