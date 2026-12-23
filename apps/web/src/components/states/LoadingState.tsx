import type { ReactNode } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export interface LoadingStateProps {
  /** Read by screen readers. */
  label?: string;
  /** A skeleton shaped like the content; a generic one is used when omitted. */
  children?: ReactNode;
  className?: string;
}

/** For loading.tsx: a skeleton plus a polite Thai announcement. */
export function LoadingState({ label = 'กำลังโหลด', children, className }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" className={cn('space-y-3', className)}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-3">
        {children ?? (
          <>
            <Skeleton className="h-7 w-2/5" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </>
        )}
      </div>
    </div>
  );
}
