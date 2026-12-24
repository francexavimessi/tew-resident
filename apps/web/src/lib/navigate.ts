import { goAway } from './going-away';

/**
 * Leaves for a page of this site with a full page load, after signing in or out: nothing the last
 * person saw stays in the router's cache. `path` must be fixed or from safeNext.
 *
 * The promise never settles, so a form that waits for it stays busy until the page is gone.
 */
export function goTo(path: string): Promise<never> {
  // Back can bring this page back from memory as it was, busy or still signed in: load it anew.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
  goAway();
  window.location.assign(path);
  return new Promise(() => undefined);
}
