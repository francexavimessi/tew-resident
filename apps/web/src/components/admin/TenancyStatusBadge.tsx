import type { TenancyItem } from '@tew-resident/shared/schemas/tenancies';
import { DoorOpen, House } from 'lucide-react';

import { cn } from '@/lib/utils';

export const TENANCY_STATUS_TH: Readonly<Record<TenancyItem['status'], string>> = {
  ACTIVE: 'อยู่ปัจจุบัน',
  ENDED: 'ย้ายออกแล้ว',
};

/** A word and an icon, never colour alone (AC-6). */
export function TenancyStatusBadge({ status }: { status: TenancyItem['status'] }) {
  const Icon = status === 'ACTIVE' ? House : DoorOpen;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 text-xs leading-6 font-semibold whitespace-nowrap',
        status === 'ACTIVE'
          ? 'border-status-available-border bg-status-available-bg text-status-available-ink'
          : 'border-transparent bg-status-occupied-bg text-status-occupied-ink',
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.5} />
      {TENANCY_STATUS_TH[status]}
    </span>
  );
}
