'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { apiRequest } from '@/lib/api/client';
import { ApiError, isNotFound, toApiError } from '@/lib/api/error';

/**
 * One item of the back office, read when its dialog opens: the list behind it may be old. While it
 * is read again there is no item, so nobody acts on what is out of date. `schema` must not change.
 */
export function useItem<Schema extends z.ZodType>(
  path: `/api/${string}`,
  schema: Schema,
  /** For an item that does not exist. */
  missing: string,
) {
  const [state, setState] = useState<{ item: z.output<Schema> | null; error: ApiError | null }>({
    item: null,
    error: null,
  });
  /** Only the latest answer counts. */
  const round = useRef(0);

  const read = useCallback(async () => {
    round.current += 1;
    const mine = round.current;
    let next: typeof state;
    try {
      next = { item: await apiRequest('GET', path, { schema }), error: null };
    } catch (failure) {
      const error = isNotFound(failure)
        ? new ApiError(404, 'NOT_FOUND', missing)
        : toApiError(failure);
      next = { item: null, error };
    }
    if (round.current === mine) setState(next);
  }, [path, schema, missing]);

  useEffect(() => {
    void read();
  }, [read]);

  const reload = useCallback(() => {
    setState({ item: null, error: null });
    void read();
  }, [read]);

  return { ...state, reload };
}
