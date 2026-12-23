import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  /** e.g. a link that clears the filters */
  action?: ReactNode;
  className?: string;
}

/** Shown when a list has nothing to show, e.g. "ยังไม่มีห้องว่างในชั้นนี้". */
export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-dashed border-line bg-surface px-4 py-6 text-center',
        className,
      )}
    >
      <p className="font-semibold text-ink">{title}</p>
      {description ? <p className="mt-1 text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
