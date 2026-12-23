import { z } from 'zod';

import { createDraft } from './draft';

export { DRAFT_HOURS } from './draft';

const text = z.string().max(500).default('');

/** What was typed in a booking form. A page cannot put a file back into a form, so never the slip. */
const draftSchema = z.object({
  contactName: text,
  contactPhone: text,
  contactEmail: text,
  moveInDate: text,
  /** A slip had been chosen: the form says that it has to be chosen again. */
  hadSlip: z.boolean().default(false),
});
export type BookingDraft = z.output<typeof draftSchema>;

export const {
  save: saveDraft,
  read: readDraft,
  clear: clearDraft,
  useSaved: useSavedDraft,
} = createDraft('tr_booking_draft', draftSchema);
