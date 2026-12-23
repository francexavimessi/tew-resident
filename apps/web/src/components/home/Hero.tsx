import { PLACEHOLDER_SRC } from '@tew-resident/shared/schemas/public';
import Image from 'next/image';
import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import type { PublicSite } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

// Half the 72rem page from 768px, the full width below.
const HERO_SIZES = '(min-width: 1152px) 560px, (min-width: 768px) 50vw, 100vw';

export interface HeroProps {
  site: PublicSite;
}

/**
 * Top of the home page: the dorm's name (the page's h1), tagline, how many rooms are free now and
 * the way to them. The first hero picture is preloaded: it is the likely LCP picture (AC-37).
 */
export function Hero({ site }: HeroProps) {
  const picture = site.heroImages[0] ?? { src: PLACEHOLDER_SRC, alt: site.name };
  const { availableCount, totalCount } = site.rooms;

  return (
    <section className="bg-primary-tint">
      <div className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-6 md:grid-cols-2 md:items-center md:gap-8 md:py-10">
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold text-ink md:text-4xl">{site.name}</h1>
          {site.tagline ? <p className="mt-1 text-base text-ink-muted">{site.tagline}</p> : null}
          <p className="mt-4 inline-flex items-center rounded-full border-2 border-status-available-border bg-status-available-bg px-3 py-1 text-sm font-semibold text-status-available-ink">
            ว่าง {availableCount} ห้อง จากทั้งหมด {totalCount} ห้อง
          </p>
          <div className="mt-5">
            <Link
              href="/rooms"
              className={cn(buttonVariants({ variant: 'primary', size: 'lg' }), 'w-full sm:w-auto')}
            >
              ดูห้องว่าง
            </Link>
          </div>
        </div>
        <div className="relative aspect-4/3 overflow-hidden rounded-2xl bg-surface">
          <Image
            src={picture.src}
            alt={picture.alt}
            fill
            sizes={HERO_SIZES}
            preload
            className="object-cover"
          />
        </div>
      </div>
    </section>
  );
}
