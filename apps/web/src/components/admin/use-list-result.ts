'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { NO_NOTICE, type Notice } from './ResultBar';

/**
 * What the last action on a list did. `show` also reads the list again; when that takes away what
 * had the focus, the heading gets it.
 */
export function useListResult(list: unknown) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);
  const hasChanged = useRef(false);

  useEffect(() => {
    if (!hasChanged.current) return;
    hasChanged.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [list]);

  return {
    heading,
    notice,
    dismiss: () => setNotice(NO_NOTICE),
    /** Null: nothing to say, only a list that is out of date. */
    show: (next: Notice | null) => {
      if (next) setNotice(next);
      hasChanged.current = true;
      router.refresh();
    },
  };
}
