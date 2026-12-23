import { AmenityIcon } from '@/components/room/AmenityIcon';
import type { PublicAmenity } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface AmenityListProps {
  amenities: readonly PublicAmenity[];
  className?: string;
}

/** Every amenity of the room and its type, icon + label (AC-42). Nothing when there are none. */
export function AmenityList({ amenities, className }: AmenityListProps) {
  if (amenities.length === 0) return null;
  return (
    <ul
      role="list"
      aria-label="สิ่งอำนวยความสะดวก"
      className={cn('grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3', className)}
    >
      {amenities.map((amenity) => (
        <li key={amenity.code} className="flex min-w-0 items-center gap-2 text-ink">
          <AmenityIcon name={amenity.icon} className="size-5 shrink-0 text-primary" />
          <span className="min-w-0">{amenity.label}</span>
        </li>
      ))}
    </ul>
  );
}
