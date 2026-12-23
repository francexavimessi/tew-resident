import { useState, useSyncExternalStore } from 'react';

/** `#token=…` of the address, or null. */
function readFragment(name: string): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get(name) || null;
}

function createFragmentStore(name: string) {
  let token: string | null | undefined;
  function take() {
    const found = readFragment(name);
    token = found ?? token ?? null;
    if (found !== null) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', pathname + search);
    }
  }
  return {
    subscribe: (changed: () => void) => {
      const onHashChange = () => {
        take();
        changed();
      };
      onHashChange();
      // Another emailed link opened in this tab changes only the fragment: no page load.
      window.addEventListener('hashchange', onHashChange);
      return () => window.removeEventListener('hashchange', onHashChange);
    },
    get: () => token,
  };
}

/**
 * The secret of an emailed link, `/page#<name>=<secret>`. A fragment is never sent to a server, so it
 * is in no log and no Referer; this also takes it out of the address bar and the history at once.
 *
 * It lives in the memory of this page only: it outlasts a mistake in the form, and is gone after a
 * reload, when the person opens the link in the email again. Undefined until the page is
 * interactive, null when there is none.
 */
export function useFragmentToken(name: string): string | null | undefined {
  const [store] = useState(() => createFragmentStore(name));
  return useSyncExternalStore(store.subscribe, store.get, () => undefined);
}
