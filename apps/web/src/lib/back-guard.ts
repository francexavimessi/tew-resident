/**
 * Lets a page hold Back until somebody has answered a question. Listeners on `window` are called in
 * the order in which they were added, capture or not, and that of the router leaves the page at
 * once. So this one is added first: instrumentation-client.ts loads it before the router starts.
 */
type Guard = (event: PopStateEvent) => void;
let guard: Guard | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => guard?.(event));
}

/** `stopImmediatePropagation()` keeps the event from the router. Returns what ends the guard. */
export function guardBack(next: Guard): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}
