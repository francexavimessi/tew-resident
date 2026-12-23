import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

// shadcn/ui Skeleton; pulses only when the user has not asked for reduced motion.
function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('rounded-md bg-line motion-safe:animate-pulse', className)}
      {...props}
    />
  );
}

export { Skeleton };
