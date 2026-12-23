import type { ImageLoaderProps } from 'next/image';

/**
 * Widths the API stores for each public picture (`/media/:fileId/w480|w960|w1600`, plan A1/T3).
 * next.config.ts uses the same list as `images.deviceSizes`, so srcset widths are honest.
 */
export const MEDIA_VARIANT_WIDTHS = [480, 960, 1600] as const;

const LARGEST = MEDIA_VARIANT_WIDTHS[MEDIA_VARIANT_WIDTHS.length - 1];

/**
 * next/image loader (`images.loaderFile`): maps a requested width to the smallest stored variant
 * that is at least that wide, or the largest one. The API picks AVIF or WebP from `Accept`.
 * `src` is a MediaRef src from the API: `/media/<fileId>` or `/media/placeholder`.
 */
export default function mediaImageLoader({ src, width }: Pick<ImageLoaderProps, 'src' | 'width'>) {
  if (!src.startsWith('/media/')) {
    throw new Error(`mediaImageLoader only serves /media/ pictures, got "${src}"`);
  }
  const variant = MEDIA_VARIANT_WIDTHS.find((w) => w >= width) ?? LARGEST;
  return `${src.replace(/\/+$/, '')}/w${variant}`;
}
