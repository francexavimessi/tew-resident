import { useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { isWithinHours, readNote, removeNote, writeNote } from './browser-store';

/**
 * What somebody typed in a form, so that a reload, a look at another room or a corrected email does
 * not cost it. It is personal, so only this tab keeps it, for DRAFT_HOURS at most, and it is
 * removed as soon as the form has done its work or is refused for good. Consent is never kept: it
 * is given each time.
 */
export const DRAFT_HOURS = 2;

const never = () => () => undefined;

export function createDraft<Schema extends z.ZodObject>(key: string, schema: Schema) {
  type Draft = z.output<Schema>;
  const stored = schema.extend({ savedAt: z.number().refine(isWithinHours(DRAFT_HOURS)) });

  const save = (draft: Draft): void =>
    writeNote('sessionStorage', key, { ...draft, savedAt: Date.now() });
  // The cast only names the type zod cannot infer for a generic schema; readNote did the checking.
  const read = () => readNote('sessionStorage', key, stored) as Draft | null;
  const clear = (): void => removeNote('sessionStorage', key);

  /** The draft as it was when the component appeared. Null in the server's HTML. */
  function useSaved(): Draft | null {
    const [store] = useState(() => {
      let draft: Draft | null | undefined;
      return () => (draft === undefined ? (draft = read()) : draft);
    });
    return useSyncExternalStore(never, store, () => null);
  }
  return { save, read, clear, useSaved };
}
