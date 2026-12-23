import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useId } from 'react';

import { cn } from '@/lib/utils';

export interface StatCardProps {
  label: string;
  /** As the API sends it. */
  value: ReactNode;
  icon: LucideIcon;
  /** Colour of the icon; the label says what it is. */
  iconClassName?: string;
  /** e.g. a link to what is counted. */
  children?: ReactNode;
}

/** One number of the dashboard. */
export function StatCard({ label, value, icon: Icon, iconClassName, children }: StatCardProps) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="rounded-2xl border border-line bg-surface p-4"
    >
      <p id={labelId} className="flex items-center gap-1.5 text-sm text-ink-muted">
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', iconClassName)} />
        {label}
      </p>
      <p className="mt-1 font-heading text-3xl font-semibold text-ink">{value}</p>
      {children}
    </div>
  );
}
