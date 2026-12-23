import { formatBaht } from '@tew-resident/shared/money';
import Image from 'next/image';
import Link from 'next/link';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import { roomLabel } from '@/components/floor-plan/RoomCardBody';
import { buttonVariants } from '@/components/ui/button';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

import { AmenityIcon } from './AmenityIcon';
import { HighlightBadges } from './HighlightBadges';
import { RoomStatusBadge } from './RoomStatusBadge';

const sqm = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

// Matches RoomPhotoGrid: 1 column, 2 from 640px, 3 from 1024px, inside a 72rem page.
const COVER_SIZES =
  '(min-width: 1152px) 368px, (min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw';

export interface RoomPhotoCardProps {
  room: PublicRoomCard;
  /** Only for the first card on the page (the likely LCP picture); the others lazy-load. */
  preload?: boolean;
}

/**
 * The photo view's room card (spec §7): 4:3 cover, up to 3 highlight tags, status badge, title,
 * size, up to 4 amenities (the API picks them), monthly rent and the move-in total. The whole card
 * is one link (the title's link stretches over it).
 */
export function RoomPhotoCard({ room, preload = false }: RoomPhotoCardProps) {
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-2xl bg-surface shadow-[0_1px_3px_rgb(23_37_61/0.08),0_4px_16px_rgb(23_37_61/0.06)] transition-shadow hover:shadow-[0_2px_6px_rgb(23_37_61/0.1),0_8px_24px_rgb(23_37_61/0.1)]">
      <div className="relative aspect-4/3 bg-primary-tint">
        <Image
          src={room.cover.src}
          alt={room.cover.alt}
          fill
          sizes={COVER_SIZES}
          preload={preload}
          className="object-cover"
        />
        <HighlightBadges tags={room.tags} className="absolute inset-x-2.5 top-2.5" />
        <RoomStatusBadge status={room.status} className="absolute bottom-2.5 left-2.5" />
      </div>

      <div className="flex flex-1 flex-col gap-3 px-3.5 pt-3 pb-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="min-w-0 truncate text-lg font-semibold text-ink">
            <Link
              href={roomHref(room.number)}
              prefetch={false}
              aria-label={roomLabel(room)}
              className="after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary"
            >
              ห้อง {room.number} · {room.typeName}
            </Link>
          </h3>
          <span className="shrink-0 text-sm text-ink-muted">{sqm.format(room.sizeSqm)} ตร.ม.</span>
        </div>

        {room.amenities.length > 0 ? (
          <ul
            role="list"
            aria-label="สิ่งอำนวยความสะดวก"
            className="-mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-muted"
          >
            {room.amenities.map((amenity) => (
              <li key={amenity.code} className="flex min-w-0 items-center gap-1">
                <AmenityIcon name={amenity.icon} className="size-3.5 shrink-0" />
                <span className="truncate">{amenity.label}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-auto flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className="text-ink">
              <span className="font-heading text-[22px] leading-none font-bold">
                {formatBaht(room.rentSatang)}
              </span>
              <span className="text-sm text-ink-muted">/เดือน</span>
            </p>
            <p className="text-xs text-ink-muted">
              เข้าอยู่วันแรก {formatBaht(room.moveInTotalSatang)}
            </p>
          </div>
          {/* Looks like a button; the stretched link above is what is clicked. */}
          <span aria-hidden="true" className={cn(buttonVariants({ variant: 'primary' }), 'px-4')}>
            ดูห้อง
          </span>
        </div>
      </div>
    </article>
  );
}
