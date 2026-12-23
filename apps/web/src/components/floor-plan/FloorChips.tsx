import Link from 'next/link';

import type { PublicFloor } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface FloorChipsProps {
  floors: readonly Pick<PublicFloor, 'number' | 'label'>[];
  /** The `floor` filter in the URL, or null for all floors. */
  selected: number | null;
  /** URL for a chip (null = "ทั้งหมด", which clears `floor`); keep the other filters in it. */
  hrefFor: (floorNumber: number | null) => string;
}

function chipClassName(current: boolean): string {
  return cn(
    'inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold whitespace-nowrap',
    current
      ? 'border-primary bg-primary text-white'
      : 'border-line bg-surface text-ink hover:border-primary',
  );
}

/**
 * Floor filter chips: links to `?floor=N`, so they work without JavaScript. The row scrolls
 * sideways inside its own box on a narrow screen.
 */
export function FloorChips({ floors, selected, hrefFor }: FloorChipsProps) {
  const chips = [
    { key: 'all', label: 'ทั้งหมด', href: hrefFor(null), current: selected === null },
    ...floors.map((floor) => ({
      key: String(floor.number),
      label: floor.label,
      href: hrefFor(floor.number),
      current: selected === floor.number,
    })),
  ];

  return (
    <nav aria-label="เลือกชั้น" className="min-w-0">
      <ul role="list" className="flex gap-2 overflow-x-auto py-1">
        {chips.map((chip) => (
          <li key={chip.key} className="shrink-0">
            <Link
              href={chip.href}
              prefetch={false}
              aria-current={chip.current ? 'page' : undefined}
              className={chipClassName(chip.current)}
            >
              {chip.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
