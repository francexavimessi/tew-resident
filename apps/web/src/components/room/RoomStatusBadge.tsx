import { ROOM_STATUS_LABEL_TH, type RoomStatus } from '@tew-resident/shared/room-status';
import { CircleCheck, CircleX, Clock, type LucideIcon, Wrench } from 'lucide-react';

import { cn } from '@/lib/utils';

const ICON: Record<RoomStatus, LucideIcon> = {
  AVAILABLE: CircleCheck,
  RESERVED: Clock,
  OCCUPIED: CircleX,
  MAINTENANCE: Wrench,
};

// Class names are written out in full so that Tailwind finds them.
const TEXT: Record<RoomStatus, string> = {
  AVAILABLE: 'text-status-available-ink',
  RESERVED: 'text-status-reserved-ink',
  OCCUPIED: 'text-status-occupied-ink',
  MAINTENANCE: 'text-status-maintenance-ink',
};

const PILL: Record<RoomStatus, string> = {
  AVAILABLE: 'bg-status-available-bg border-status-available-border',
  RESERVED: 'bg-status-reserved-bg border-status-reserved-border',
  OCCUPIED: 'bg-status-occupied-bg border-transparent',
  MAINTENANCE: 'bg-status-maintenance-bg border-dashed border-status-maintenance-border',
};

/**
 * Background and border of a larger surface in a status colour, such as a floor-plan tile
 * (spec §7: 2px solid green, 1px amber, none, 1px dashed purple).
 */
export const ROOM_STATUS_SURFACE: Readonly<Record<RoomStatus, string>> = {
  AVAILABLE: 'bg-status-available-bg border-2 border-status-available-border',
  RESERVED: 'bg-status-reserved-bg border border-status-reserved-border',
  OCCUPIED: 'bg-status-occupied-bg border border-transparent',
  MAINTENANCE: 'bg-status-maintenance-bg border border-dashed border-status-maintenance-border',
};

export interface RoomStatusBadgeProps {
  status: RoomStatus;
  /** `plain` drops the pill background, for use on a surface that already has the status colour. */
  variant?: 'pill' | 'plain' | undefined;
  className?: string | undefined;
}

/** Room status as colour + icon + Thai word, so it never depends on colour alone (AC-6). */
export function RoomStatusBadge({ status, variant = 'pill', className }: RoomStatusBadgeProps) {
  const Icon = ICON[status];
  return (
    <span
      data-status={status}
      className={cn(
        'inline-flex items-center gap-1 text-xs leading-5 font-semibold whitespace-nowrap',
        TEXT[status],
        variant === 'pill' && ['rounded-full border px-2', PILL[status]],
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.5} />
      {ROOM_STATUS_LABEL_TH[status]}
    </span>
  );
}
