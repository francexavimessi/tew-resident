import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Reads the page again when somebody comes back to it from another tab or app. */
export function useRefreshOnReturn(isActive = true): void {
  const router = useRouter();
  useEffect(() => {
    if (!isActive) return;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isActive, router]);
}
