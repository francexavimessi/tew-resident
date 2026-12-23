'use client';

import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';

export interface NoticeProps {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  /** It took the place of a form: moves the focus here, so a screen reader reads it. */
  isResult?: boolean;
}

/** What a page says instead of its form: it worked, or it cannot be used. */
export function Notice({ icon: Icon, title, children, isResult = false }: NoticeProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isResult) heading.current?.focus();
  }, [isResult]);
  return (
    <div className="space-y-3 text-ink">
      <Icon aria-hidden="true" className="size-8 text-primary" />
      <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
        {title}
      </h2>
      {children}
    </div>
  );
}
