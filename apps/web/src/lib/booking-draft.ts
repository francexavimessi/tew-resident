import { useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { isWithinHours, readNote, removeNote, writeNote } from './browser-store';

/**
 * What somebody typed in the booking form, so that a reload, a look at another room or a corrected
 * email does not cost it. It is personal, so only this tab keeps it, for DRAFT_HOURS at most, and
 * it is removed as soon as the booking is made or refused for good. Consent and the slip are never
 * kept: the first is given each time, and a page cannot put a file back into a form.
 */
export const DRAFT_HOURS = 2;

const KEY = 'tr_booking_draft';
const text = z.string().max(500).default('');

const draftSchema = z.object({
  contactName: text,
  contactPhone: text,
  contactEmail: text,
  moveInDate: text,
  /** A slip had been chosen: the form says that it has to be chosen again. */
  hadSlip: z.boolean().default(false),
});
export type BookingDraft = z.output<typeof draftSchema>;

const storedSchema = draftSchema.extend({
  savedAt: z.number().refine(isWithinHours(DRAFT_HOURS)),
});

export const saveDraft = (draft: BookingDraft): void =>
  writeNote('sessionStorage', KEY, { ...draft, savedAt: Date.now() });
export const readDraft = (): BookingDraft | null => readNote('sessionStorage', KEY, storedSchema);
export const clearDraft = (): void => removeNote('sessionStorage', KEY);

const never = () => () => undefined;

/** The draft as it was when the component appeared. Null in the server's HTML. */
export function useSavedDraft(): BookingDraft | null {
  const [store] = useState(() => {
    let draft: BookingDraft | null | undefined;
    return () => (draft === undefined ? (draft = readDraft()) : draft);
  });
  return useSyncExternalStore(never, store, () => null);
}
