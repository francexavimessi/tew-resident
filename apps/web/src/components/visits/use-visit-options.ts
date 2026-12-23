import { publicRoomsSchema } from '@tew-resident/shared/schemas/public';
import { visitSlotsSchema } from '@tew-resident/shared/schemas/visit-slots';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';
import { useCallback, useEffect, useRef, useState } from 'react';

import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import { toVisitRooms, type VisitOptions } from '@/lib/visit-options';

const STALE_MS = 60_000;

async function readOptions(): Promise<VisitOptions> {
  const [rooms, { slots }] = await Promise.all([
    apiRequest('GET', '/api/public/rooms?available=1', { schema: publicRoomsSchema }),
    apiRequest('GET', '/api/public/visit-slots', { schema: visitSlotsSchema }),
  ]);
  return { today: bangkokDayOf(new Date()), rooms: toVisitRooms(rooms), slots };
}

/**
 * The rooms and slots on offer: from the server with the page, or read here when `initial` is null.
 * They are read again when somebody comes back to the page after a while, since slots fill up and
 * pass. Nothing is promised: the API decides when the form is sent.
 */
export function useVisitOptions(initial: VisitOptions | null) {
  const [options, setOptions] = useState(initial);
  const [error, setError] = useState<ApiError | null>(null);
  const readAt = useRef<number | null>(null);

  /** Never fails: what is shown stays when there is no answer. */
  const reload = useCallback(
    () =>
      readOptions().then(
        (now) => {
          readAt.current = Date.now();
          setOptions(now);
          setError(null);
        },
        (failure: unknown) => setError(toApiError(failure)),
      ),
    [],
  );

  const isMissing = initial === null;
  useEffect(() => {
    if (isMissing) void reload();
    else readAt.current = Date.now();
    const onVisibility = () => {
      const age = Date.now() - (readAt.current ?? 0);
      if (document.visibilityState === 'visible' && age > STALE_MS) void reload();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [isMissing, reload]);

  return { options, error, reload };
}
