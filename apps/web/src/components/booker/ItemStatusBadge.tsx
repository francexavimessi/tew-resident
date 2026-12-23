import type { BookerBooking, BookerVisit } from '@tew-resident/shared/schemas/booker';
import { CircleCheck, CircleX, Clock, type LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

type ItemStatus = BookerBooking['status'] | BookerVisit['status'];

const WAITING = 'bg-status-reserved-bg text-status-reserved-ink border-status-reserved-border';
const GOOD = 'bg-status-available-bg text-status-available-ink border-status-available-border';
const OVER = 'bg-status-occupied-bg text-status-occupied-ink border-transparent';

const LOOK: Record<ItemStatus, readonly [label: string, icon: LucideIcon, className: string]> = {
  PENDING: ['รออนุมัติ', Clock, WAITING],
  APPROVED: ['อนุมัติแล้ว', CircleCheck, GOOD],
  CHECKED_IN: ['เข้าอยู่แล้ว', CircleCheck, GOOD],
  REJECTED: ['ปฏิเสธ', CircleX, OVER],
  EXPIRED: ['หมดเวลากันห้อง', CircleX, OVER],
  REQUESTED: ['รอหอพักยืนยัน', Clock, WAITING],
  CONFIRMED: ['ยืนยันนัดแล้ว', CircleCheck, GOOD],
  ATTENDED: ['มาดูห้องแล้ว', CircleCheck, OVER],
  NO_SHOW: ['ไม่ได้มาตามนัด', CircleX, OVER],
  CANCELLED: ['ยกเลิก', CircleX, OVER],
};

/** The word on the badge. */
export const itemStatusLabel = (status: ItemStatus): string => LOOK[status][0];

/** The status of a booking or viewing: a word and an icon, never colour alone (AC-6). */
export function ItemStatusBadge({ status }: { status: ItemStatus }) {
  const [label, Icon, className] = LOOK[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 text-xs leading-6 font-semibold whitespace-nowrap',
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.5} />
      {label}
    </span>
  );
}
