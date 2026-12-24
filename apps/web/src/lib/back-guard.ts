/**
 * Lets a page hold Back until somebody has answered a question. Listeners on `window` are called in
 * the order in which they were added, capture or not, and that of the router leaves the page at
 * once. So this one is added first: instrumentation-client.ts loads it before the router starts.
 */
type Guard = () => boolean;
/** The last one is on top, such as a dialog over a page with a guard of its own. */
let guards: readonly Guard[] = [];

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    if ([...guards].reverse().some((guard) => guard())) event.stopImmediatePropagation();
  });
}

/**
 * `guard` returns true to keep Back from the router, after it has put the address of the page back;
 * false when there is nothing to ask. Returns what ends the guard.
 */
export function guardBack(guard: Guard): () => void {
  guards = [...guards, guard];
  return () => {
    guards = guards.filter((other) => other !== guard);
  };
}
