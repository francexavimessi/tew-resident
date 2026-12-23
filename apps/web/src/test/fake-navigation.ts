import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';

/**
 * next/navigation for components that keep something in the address: like Next, useSearchParams
 * follows window.history. Use it as `vi.mock('next/navigation', () => import('@/test/fake-navigation'))`.
 */
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
for (const name of ['pushState', 'replaceState'] as const) {
  const original = window.history[name].bind(window.history);
  window.history[name] = (...args: Parameters<History['pushState']>) => {
    original(...args);
    tell();
  };
}
window.addEventListener('popstate', tell);

export const refresh = vi.fn();
export const push = vi.fn((href: string) => window.history.pushState(null, '', href));
export const useRouter = () => ({ refresh, push });
export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => window.location.search,
  );
  return new URLSearchParams(search);
}
