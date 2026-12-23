import Image from 'next/image';

import { fullSizeHref } from '@/components/room/RoomGallery';
import type { MediaRef } from '@/lib/api/public-types';

export interface FloorPlanImageProps {
  plan: MediaRef;
  typeName: string;
}

/** The room type's floor plan (AC-42), loaded lazily and linked to its full size. */
export function FloorPlanImage({ plan, typeName }: FloorPlanImageProps) {
  return (
    <figure>
      <a
        href={fullSizeHref(plan.src)}
        className="relative block aspect-4/3 max-w-xl overflow-hidden rounded-2xl border border-line bg-surface"
      >
        <Image
          src={plan.src}
          alt={plan.alt}
          fill
          sizes="(min-width: 640px) 576px, 100vw"
          className="object-contain"
        />
      </a>
      <figcaption className="mt-1.5 text-sm text-ink-muted">
        แผนผังห้องแบบ{typeName} (ใช้ร่วมทุกห้องประเภทนี้)
      </figcaption>
    </figure>
  );
}
