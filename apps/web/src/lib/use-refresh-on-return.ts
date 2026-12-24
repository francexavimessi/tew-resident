import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How many parts of the page would lose something now. */
let holds = 0;

/** While `isHeld`, useRefreshOnReturn waits: for a part of the page, such as a chosen file. */
export function useHoldRefresh(isHeld: boolean): void {
  useEffect(() => {
    if (!isHeld) return;
    holds += 1;
    return () => {
      holds -= 1;
    };
  }, [isHeld]);
}

/**
 * Reads the page again when somebody comes back to it from another tab or app. A refresh that fails
 * is no no-op in Next: without a network it loads the whole page, an error of the API shows
 * error.tsx instead of it, and an ended session opens the login page. What was typed is gone then.
 * So it waits while a dialog is open; for something on the page itself, set `isActive` or use
 * useHoldRefresh.
 */
export function useRefreshOnReturn(isActive = true): void {
  const router = useRouter();
  useEffect(() => {
    if (!isActive) return;
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || holds > 0) return;
      if (document.querySelector('[role="dialog"]') === null) router.refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isActive, router]);
}
