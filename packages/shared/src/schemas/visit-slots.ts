import { z } from 'zod';

/** The slots of viewings on offer (AC-54, T23). For everyone, so nothing here is about a person. */

/** How many other slots come with SLOT_FULL. */
export const MAX_NEXT_SLOTS = 3;

export const visitSlotSchema = z
  .object({
    /** Send it back as `slotStartsAt`: a slot is known by its start. */
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    /** Places left; 0 is full. */
    remaining: z.int().min(0),
  })
  .strict();

/** GET /api/public/visit-slots, in order of time. Empty while viewings are off. */
export const visitSlotsSchema = z.object({ slots: z.array(visitSlotSchema) }).strict();

export type VisitSlot = z.output<typeof visitSlotSchema>;
