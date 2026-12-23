import { MAX_VISIT_ROOMS } from '@tew-resident/shared/schemas/visits';
import { type RefObject, useEffect, useState } from 'react';

import { fillEmptyFields, textFieldOf } from '@/components/forms/draft-fields';
import {
  EMPTY_VISIT_DRAFT,
  readVisitDraft,
  saveVisitDraft,
  useSavedVisitDraft,
  type VisitDraft,
} from '@/lib/visit-draft';
import { isFree, slotDay, slotDays, type VisitOptions } from '@/lib/visit-options';

const TEXTS = ['contactName', 'contactPhone', 'contactEmail', 'note'] as const;

/** ?room= has done its work once the draft has the rooms: a reload must not tick it again. */
function forgetRoomOfLink() {
  if (window.location.search && readVisitDraft()) {
    window.history.replaceState(null, '', window.location.pathname);
  }
}

/**
 * What is chosen in the form of a viewing: from the draft of this tab and the room of the link
 * first, then by the visitor. Only what is still on offer counts, so a room or a slot that somebody
 * else took is not chosen any more once the options are read again.
 */
export function useVisitChoice({ rooms, slots }: VisitOptions, roomOfLink?: string) {
  const draft = useSavedVisitDraft();
  const [chosenRooms, setChosenRooms] = useState<readonly string[]>();
  const [chosenSlot, setChosenSlot] = useState<string | null>();
  const [chosenDay, setChosenDay] = useState<string>();

  const wantedRooms =
    chosenRooms ??
    [...(roomOfLink ? [roomOfLink] : []), ...(draft?.roomNumbers ?? [])].slice(0, MAX_VISIT_ROOMS);
  const find = (wanted: string) =>
    rooms.find(({ number }) => number.toLowerCase() === wanted.toLowerCase())?.number;
  const roomNumbers = [...new Set(wantedRooms.flatMap((wanted) => find(wanted) ?? []))];
  const goneRooms = [...new Set(wantedRooms.filter((wanted) => find(wanted) === undefined))];

  const wantedSlot = chosenSlot === undefined ? draft?.slotStartsAt : chosenSlot;
  const slot = slots.find((each) => each.startsAt === wantedSlot && isFree(each))?.startsAt ?? null;

  const days = slotDays(slots);
  const wantedDay = chosenDay ?? (wantedSlot ? slotDay(wantedSlot) : undefined);
  const day = days.find((each) => each.day === wantedDay) ?? days.find((each) => !each.isFull);

  const keep = (changes: Partial<VisitDraft>) =>
    saveVisitDraft({
      ...(readVisitDraft() ?? { ...EMPTY_VISIT_DRAFT, roomNumbers, slotStartsAt: slot }),
      ...changes,
    });

  return {
    roomNumbers,
    /** Chosen before, and not free now. */
    goneRooms,
    days,
    day,
    slot,
    setRooms: (numbers: readonly string[]) => {
      setChosenRooms(numbers);
      keep({ roomNumbers: [...numbers] });
      forgetRoomOfLink();
    },
    setSlot: (startsAt: string | null) => {
      setChosenSlot(startsAt);
      if (startsAt) setChosenDay(slotDay(startsAt));
      keep({ slotStartsAt: startsAt });
    },
    setDay: (next: string) => {
      setChosenDay(next);
      // A slot nobody sees must not stay chosen.
      setChosenSlot(null);
      keep({ slotStartsAt: null });
    },
    draft,
    keep,
  };
}

export type VisitChoice = ReturnType<typeof useVisitChoice>;

/** Puts what was typed before into the empty fields. Returns what keeps the rest: for onChange. */
export function useVisitTexts(
  form: RefObject<HTMLFormElement | null>,
  { draft, keep }: Pick<VisitChoice, 'draft' | 'keep'>,
) {
  useEffect(() => {
    if (form.current && draft) fillEmptyFields(form.current, TEXTS, draft);
  }, [draft, form]);

  return () => {
    const typed = TEXTS.flatMap((name) => {
      const field = form.current && textFieldOf(form.current, name);
      // The form of a proven email does not ask for it.
      return field ? [[name, field.value] as const] : [];
    });
    keep(Object.fromEntries(typed));
  };
}
