import { ROOM_NUMBER_PATTERN } from '@tew-resident/shared/room-numbering';
import { MAX_VISIT_NOTE_LENGTH, MAX_VISIT_ROOMS } from '@tew-resident/shared/schemas/visits';
import { z } from 'zod';

import { createDraft } from './draft';

const text = z.string().max(500);

/** What was filled in for a viewing. */
const draftSchema = z.object({
  contactName: text,
  contactPhone: text,
  contactEmail: text,
  note: z.string().max(MAX_VISIT_NOTE_LENGTH),
  roomNumbers: z.array(z.string().regex(ROOM_NUMBER_PATTERN)).max(MAX_VISIT_ROOMS),
  slotStartsAt: z.iso.datetime().nullable(),
});
export type VisitDraft = z.output<typeof draftSchema>;

export const EMPTY_VISIT_DRAFT: VisitDraft = {
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  note: '',
  roomNumbers: [],
  slotStartsAt: null,
};

export const {
  save: saveVisitDraft,
  read: readVisitDraft,
  clear: clearVisitDraft,
  useSaved: useSavedVisitDraft,
} = createDraft('tr_visit_draft', draftSchema);
