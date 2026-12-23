import { Lightbulb, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface TipBoxProps {
  title?: ReactNode;
  children: ReactNode;
  icon?: LucideIcon;
  className?: string;
}

/** Warm yellow box for advice: deposit transfer steps, reassurance, "a viewing does not hold the room". */
export function TipBox({ title, children, icon: Icon = Lightbulb, className }: TipBoxProps) {
  return (
    <div
      className={cn(
        'flex gap-2 rounded-xl border border-tip-line bg-tip-bg px-3 py-2.5 text-sm text-tip-ink',
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}
