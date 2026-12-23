import { PHOTO_CATEGORIES, PHOTO_CATEGORY_LABEL_TH } from '@tew-resident/shared/photo-alt';
import Image from 'next/image';

import type { GalleryItem } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

// A slide is 88% of a phone screen (the next picture peeks in), 70% from 640px, and 85% of the
// main column (about 620px) next to the price card from 1024px.
const SLIDE_SIZES =
  '(min-width: 1152px) 620px, (min-width: 1024px) 55vw, (min-width: 640px) 70vw, 88vw';

/** id of the gallery's n-th picture (1-based), the target of the category links. */
export function galleryPhotoId(index: number): string {
  return `gallery-photo-${index + 1}`;
}

/** The largest stored size of a picture: what the link opens without JavaScript. */
export function fullSizeHref(src: string): string {
  return `${src}/w1600`;
}

export interface RoomGalleryProps {
  roomNumber: string;
  /** From the API: the cover first, at least one picture (the placeholder when there is none). */
  items: readonly GalleryItem[];
}

/**
 * The room's pictures (AC-42) as a strip that swipes with CSS scroll-snap, so it works without
 * JavaScript (AC-34). Each picture links to its full size; GalleryLightbox turns those links into
 * a full-screen viewer when JavaScript runs. The first picture is preloaded (the likely LCP
 * picture, AC-37), the rest load lazily. Links per category ("ห้อง 3", "ห้องน้ำ 1") jump to the
 * first picture of each.
 */
export function RoomGallery({ roomNumber, items }: RoomGalleryProps) {
  const total = items.length;
  const categories = PHOTO_CATEGORIES.map((category) => ({
    category,
    first: items.findIndex((item) => item.category === category),
    count: items.filter((item) => item.category === category).length,
  })).filter(({ count }) => count > 0);

  return (
    <div>
      <ul
        role="list"
        aria-label={`รูปห้อง ${roomNumber}`}
        className="flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain rounded-2xl [scrollbar-width:none]"
      >
        {items.map((item, index) => (
          <li
            key={`${index}-${item.src}`}
            id={galleryPhotoId(index)}
            className={cn(
              'relative aspect-4/3 shrink-0 snap-start overflow-hidden rounded-2xl bg-primary-tint',
              total === 1 ? 'w-full' : 'w-[88%] sm:w-[70%] lg:w-[85%]',
            )}
          >
            <a
              href={fullSizeHref(item.src)}
              data-gallery-index={index}
              aria-label={`ดูรูปเต็มจอ: ${item.alt} (รูปที่ ${index + 1} จาก ${total})`}
              className="block size-full"
            >
              <Image
                src={item.src}
                alt={item.alt}
                fill
                sizes={
                  total === 1
                    ? '(min-width: 1152px) 730px, (min-width: 1024px) 65vw, 100vw'
                    : SLIDE_SIZES
                }
                preload={index === 0}
                className="object-cover"
              />
            </a>
            {item.caption ? (
              <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/70 to-transparent px-3 pt-6 pb-2 text-sm text-white">
                {item.caption}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      {categories.length > 1 ? (
        <nav aria-label="หมวดรูป" className="mt-2">
          <ul role="list" className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
            {categories.map(({ category, first, count }) => (
              <li key={category} className="shrink-0">
                <a
                  href={`#${galleryPhotoId(first)}`}
                  className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-3.5 text-sm font-semibold text-ink hover:border-primary"
                >
                  {PHOTO_CATEGORY_LABEL_TH[category]} {count}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
