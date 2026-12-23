import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface ErrorStateProps {
  title?: ReactNode;
  description?: ReactNode;
  /** e.g. a retry button that calls reset() in error.tsx */
  action?: ReactNode;
  className?: string;
}

/** For error.tsx: a Thai message announced as an alert. Never shows technical details. */
export function ErrorState({
  title = 'เกิดข้อผิดพลาด',
  description = 'กรุณาลองใหม่อีกครั้ง',
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn('rounded-2xl border border-line bg-surface px-4 py-6 text-center', className)}
    >
      {/* CTA orange is only allowed as an icon here: as text on the page it is under 4.5:1. */}
      <CircleAlert aria-hidden="true" className="mx-auto size-8 text-cta" />
      <p className="mt-2 font-semibold text-ink">{title}</p>
      {description ? <p className="mt-1 text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
