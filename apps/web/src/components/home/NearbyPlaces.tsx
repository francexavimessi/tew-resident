import {
  GraduationCap,
  Hospital,
  type LucideIcon,
  MapPin,
  Store,
  TrainFront,
  Utensils,
} from 'lucide-react';

import type { PublicSite } from '@/lib/api/public-types';
import { formatDistance } from '@/lib/contact';
import { cn } from '@/lib/utils';

// Categories are free text in the settings; these get their own icon, the rest a map pin.
const CATEGORY_ICON: Readonly<Record<string, LucideIcon>> = {
  transit: TrainFront,
  food: Utensils,
  education: GraduationCap,
  hospital: Hospital,
  shopping: Store,
};

export function PlaceIcon({ category, className }: { category: string; className: string }) {
  const Icon = CATEGORY_ICON[category] ?? MapPin;
  return <Icon aria-hidden="true" className={className} />;
}

export interface NearbyPlacesProps {
  places: PublicSite['nearbyPlaces'];
  className?: string;
}

/** Places near the dorm with their distance ("350 ม.", "1.2 กม."). Nothing when there are none. */
export function NearbyPlaces({ places, className }: NearbyPlacesProps) {
  if (places.length === 0) return null;
  return (
    <ul
      role="list"
      aria-label="สถานที่ใกล้เคียง"
      className={cn('divide-y divide-line rounded-2xl border border-line bg-surface', className)}
    >
      {places.map((place, index) => (
        <li key={`${index}-${place.name}`} className="flex items-center gap-3 px-4 py-3">
          <PlaceIcon category={place.category} className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-ink">{place.name}</p>
            {place.note ? <p className="text-sm text-ink-muted">{place.note}</p> : null}
          </div>
          {place.distanceM === null ? null : (
            <span className="shrink-0 text-sm text-ink-muted">
              {formatDistance(place.distanceM)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
