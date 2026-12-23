import type { RoomsView } from '@tew-resident/shared/rooms-view';
import { Images, LayoutGrid, type LucideIcon } from 'lucide-react';
import Link from 'next/link';

import { type RoomsFilters, roomsHref } from '@/lib/rooms-search';
import { cn } from '@/lib/utils';

const VIEWS: readonly { view: RoomsView; label: string; icon: LucideIcon }[] = [
  { view: 'photos', label: 'รูปห้อง', icon: Images },
  { view: 'plan', label: 'ผังชั้น', icon: LayoutGrid },
];

export interface ViewToggleProps {
  current: RoomsView;
  /** Kept in both links, so switching the view never loses a filter. */
  filters: RoomsFilters;
}

/**
 * Photo cards ↔ floor plan (AC-41): two links to `?view=photos|plan`, so the view is in the URL,
 * survives a reload and works without JavaScript.
 */
export function ViewToggle({ current, filters }: ViewToggleProps) {
  return (
    <nav aria-label="มุมมอง">
      <ul role="list" className="flex gap-1 rounded-xl border border-control-border bg-surface p-1">
        {VIEWS.map(({ view, label, icon: Icon }) => {
          const isCurrent = view === current;
          return (
            <li key={view} className="flex-1">
              <Link
                href={roomsHref(filters, view)}
                prefetch={false}
                aria-current={isCurrent ? 'page' : undefined}
                className={cn(
                  'flex h-10 items-center justify-center gap-1.5 rounded-[9px] text-sm font-semibold',
                  isCurrent ? 'bg-primary text-white' : 'text-ink hover:bg-primary-tint',
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
