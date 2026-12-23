import type { ReactNode } from 'react';

import { EmptyState } from '@/components/states/EmptyState';
import type { PublicFloor } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface FloorSectionProps {
  floor: Pick<PublicFloor, 'number' | 'label' | 'availableCount' | 'totalCount'> & {
    rooms: readonly unknown[];
  };
  /** Shown instead of `children` when the floor has no rooms to show. */
  emptyText: string;
  /** Beside the heading, on /admin/rooms. */
  actions?: ReactNode;
  children: ReactNode;
}

/** id of a floor's heading; unique on the page, also usable as a link target. */
export function floorHeadingId(floorNumber: number): string {
  return `floor-${floorNumber}`;
}

/**
 * One floor, shared by the floor plan and the photo view: a section named by its heading
 * "ชั้น 3 · ว่าง 4/10 ห้อง". The counts come from the API (they ignore "available only").
 */
export function FloorSection({ floor, emptyText, actions, children }: FloorSectionProps) {
  const headingId = floorHeadingId(floor.number);
  const heading = (
    <h2
      id={headingId}
      className={cn('text-lg font-semibold text-ink', actions === undefined && 'mb-2.5')}
    >
      {floor.label} ·{' '}
      <span
        className={cn(
          'font-sans text-sm font-semibold',
          floor.availableCount > 0 ? 'text-status-available-ink' : 'text-ink-muted',
        )}
      >
        ว่าง {floor.availableCount}/{floor.totalCount} ห้อง
      </span>
    </h2>
  );
  return (
    <section aria-labelledby={headingId} className="scroll-mt-4">
      {actions === undefined ? (
        heading
      ) : (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          {heading}
          {actions}
        </div>
      )}
      {floor.rooms.length === 0 ? <EmptyState title={emptyText} /> : children}
    </section>
  );
}
