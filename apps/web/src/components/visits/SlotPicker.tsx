'use client';

import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import { useId } from 'react';

import { FieldError } from '@/components/ui/field';
import { isFree, longDay, slotTime } from '@/lib/visit-options';

import { ChoiceTile } from './ChoiceTile';

export interface SlotPickerProps {
  day: string;
  /** Those of `day`. */
  slots: readonly VisitSlot[];
  /** `startsAt` of the slot that is chosen. */
  value: string | null;
  onChange: (startsAt: string) => void;
  error?: string | undefined;
}

/** The time of a viewing. The start of the slot goes to the API as `slotStartsAt` (AC-54). */
export function SlotPicker({ day, slots, value, onChange, error }: SlotPickerProps) {
  const id = useId();
  // The shortest: one that was taken before the slots were made shorter keeps its later end.
  const lengths = slots.map((slot) => Date.parse(slot.endsAt) - Date.parse(slot.startsAt));
  const minutes = lengths.length > 0 ? Math.min(...lengths) / 60_000 : null;
  return (
    <div>
      <p id={id} className="text-sm font-semibold text-ink">
        รอบ{longDay(day)}
      </p>
      {minutes ? <p className="mb-1 text-sm text-ink-muted">รอบละ {minutes} นาที</p> : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      {/* The group takes the focus of an error: its first radio can be a full slot. */}
      <div
        role="radiogroup"
        tabIndex={-1}
        aria-labelledby={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="mt-1 grid grid-cols-3 gap-2 rounded-xl sm:grid-cols-4"
      >
        {slots.map((slot) => (
          <ChoiceTile
            key={slot.startsAt}
            name="slotStartsAt"
            value={slot.startsAt}
            isChecked={slot.startsAt === value}
            isDisabled={!isFree(slot)}
            onChoose={() => onChange(slot.startsAt)}
          >
            <span className="font-semibold whitespace-nowrap">{slotTime(slot.startsAt)} น.</span>{' '}
            <span className="text-xs">{isFree(slot) ? `เหลือ ${slot.remaining} ที่` : 'เต็ม'}</span>
          </ChoiceTile>
        ))}
      </div>
    </div>
  );
}
