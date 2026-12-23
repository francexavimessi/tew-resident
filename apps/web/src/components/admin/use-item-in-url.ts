'use client';

import { idSchema } from '@tew-resident/shared/schemas/fields';
import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

const NAME = 'id';

function go(how: 'pushState' | 'replaceState', id: string | null) {
  const query = new URLSearchParams(window.location.search);
  if (id === null) query.delete(NAME);
  else query.set(NAME, id);
  const text = query.toString();
  // Next follows both, without asking the server for the list again.
  window.history[how](null, '', window.location.pathname + (text ? `?${text}` : ''));
}

/**
 * The item of a list that is open, as `?id=`: a link from the bell or an email opens it, and Back
 * closes it. The id goes into the path of requests, so anything but a UUID opens nothing.
 */
export function useItemInUrl() {
  const parsed = idSchema.safeParse(useSearchParams().get(NAME));
  const open = useCallback((id: string) => go('pushState', id), []);
  /** With an id: only if that one is still open. */
  const close = useCallback((only?: string) => {
    const now = new URLSearchParams(window.location.search).get(NAME);
    if (now !== null && (only === undefined || only === now)) go('replaceState', null);
  }, []);
  return { openId: parsed.success ? parsed.data : null, open, close };
}
