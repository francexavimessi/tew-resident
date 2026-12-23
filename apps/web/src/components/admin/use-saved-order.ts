import { useRef, useState } from 'react';

import { ApiError, toApiError } from '@/lib/api/error';

export interface SavedOrderOptions<Item> {
  /** As the server has them. */
  items: readonly Item[];
  /** Saves this order and returns the list. */
  save: (ids: string[]) => Promise<readonly Item[]>;
  onSaved: (items: readonly Item[]) => void;
  /** 409 LIST_CHANGED: reads the list again and shows it. */
  onChangedElsewhere: () => Promise<unknown>;
}

/**
 * The order of a list that is saved with every move. The new order shows at once; moves that are
 * made while one is being saved are saved together after it. When it cannot be saved, the list goes
 * back to the order of the server.
 */
export function useSavedOrder<Item extends { id: string }>({
  items,
  save,
  onSaved,
  onChangedElsewhere,
}: SavedOrderOptions<Item>) {
  const [wanted, setWanted] = useState<readonly string[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const next = useRef<string[] | null>(null);
  const isRunning = useRef(false);

  const places = new Map(wanted?.map((id, index) => [id, index]));
  const isSameList = places.size === items.length && items.every(({ id }) => places.has(id));
  const ordered = isSameList
    ? [...items].sort((a, b) => (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0))
    : items;

  async function reorder(ids: string[]) {
    setWanted(ids);
    setError(null);
    next.current = ids;
    if (isRunning.current) return;
    isRunning.current = true;
    let saved: readonly Item[] | undefined;
    let failure: ApiError | null = null;
    try {
      while (next.current !== null) {
        const now: string[] = next.current;
        next.current = null;
        saved = await save(now);
      }
    } catch (caught) {
      next.current = null;
      failure = toApiError(caught);
    }
    if (saved) onSaved(saved);
    if (failure?.code === 'LIST_CHANGED') {
      await onChangedElsewhere().catch(() => undefined);
      failure = new ApiError(
        409,
        'LIST_CHANGED',
        'มีรายการเพิ่มหรือถูกลบระหว่างที่จัดลำดับ แสดงรายการล่าสุดให้แล้ว กรุณาจัดลำดับอีกครั้ง',
      );
    }
    setWanted(null);
    setError(failure);
    isRunning.current = false;
  }

  return { ordered, reorder, error, clearError: () => setError(null) };
}
