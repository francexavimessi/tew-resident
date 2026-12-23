'use client';

import { formatBaht } from '@tew-resident/shared/money';
import { MAX_VISIT_ROOMS } from '@tew-resident/shared/schemas/visits';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import type { VisitRoom } from '@/lib/visit-options';

export interface RoomMultiSelectProps {
  /** Only rooms that are free, by floor. */
  rooms: readonly VisitRoom[];
  /** Numbers of `rooms`. */
  selected: readonly string[];
  /** Were chosen, and are not free now. */
  gone?: readonly string[];
  onChange: (numbers: readonly string[]) => void;
  error?: string | undefined;
}

/**
 * One to five rooms for one viewing (AC-55). Somebody who comes from the page of a room sees that
 * room only, so the rest of the form is near, and can open the whole list.
 */
export function RoomMultiSelect({
  rooms,
  selected,
  gone = [],
  onChange,
  error,
}: RoomMultiSelectProps) {
  const id = useId();
  const [isOpen, setOpen] = useState(false);
  /** The short list, once something in it was pressed: a room that is unticked stays in sight. */
  const [pinned, setPinned] = useState<readonly string[]>();

  const short = rooms.filter(({ number }) => (pinned ?? selected).includes(number));
  const isWhole = isOpen || short.length === 0 || error !== undefined;
  const shown = isWhole ? rooms : short;
  const floors = [...new Set(shown.map(({ floor }) => floor))];
  const isFull = selected.length >= MAX_VISIT_ROOMS;

  function toggle(number: string, isChecked: boolean) {
    setPinned(pinned ?? selected);
    onChange(isChecked ? [...selected, number] : selected.filter((each) => each !== number));
  }

  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-ink">
        ห้องที่อยากดู (ไม่เกิน {MAX_VISIT_ROOMS} ห้อง)
      </legend>
      <p role="status" className="mb-2 text-sm text-ink-muted">
        {isFull
          ? `ครบ ${MAX_VISIT_ROOMS} ห้องแล้ว ถ้าอยากดูห้องอื่น ให้เอาบางห้องออกก่อน`
          : `เลือกแล้ว ${selected.length} จาก ${MAX_VISIT_ROOMS} ห้อง`}
      </p>
      {gone.length > 0 && !error ? (
        <p className="mb-2 text-sm font-semibold text-ink">
          ห้อง {gone.join(', ')} นัดดูไม่ได้ในตอนนี้ เลือกห้องอื่นที่ว่างได้
        </p>
      ) : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      <div className="space-y-3">
        {floors.map((floor, index) => (
          <div key={floor}>
            <p id={`${id}-${index}`} className="mb-1 text-xs font-semibold text-ink-muted">
              {floor}
            </p>
            <ul
              role="list"
              aria-labelledby={`${id}-${index}`}
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
            >
              {shown
                .filter((room) => room.floor === floor)
                .map(({ number, typeName, rentSatang }) => {
                  const isChecked = selected.includes(number);
                  return (
                    <li key={number}>
                      <label className="flex h-full min-h-14 items-start gap-2 rounded-xl border border-control-border bg-surface px-2.5 py-2 text-ink has-checked:border-primary has-checked:bg-primary-tint has-disabled:border-line has-disabled:bg-ground has-disabled:text-ink-muted">
                        <input
                          type="checkbox"
                          name="roomNumbers"
                          value={number}
                          checked={isChecked}
                          disabled={isFull && !isChecked}
                          onChange={(event) => toggle(number, event.target.checked)}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={error ? `${id}-error` : undefined}
                          className="mt-0.5 size-5 shrink-0 accent-primary"
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold">{number}</span>{' '}
                          <span className="block text-xs wrap-break-word">{typeName}</span>{' '}
                          <span className="block text-xs">{formatBaht(rentSatang)}/เดือน</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </div>
      {short.length > 0 && error === undefined ? (
        <Button
          type="button"
          variant="ghost"
          className="mt-1 -ml-5"
          aria-expanded={isOpen}
          onClick={() => {
            setPinned(selected);
            setOpen(!isOpen);
          }}
        >
          {isOpen ? 'แสดงเฉพาะห้องที่เลือก' : 'เลือกห้องอื่นเพิ่ม'}
        </Button>
      ) : null}
    </fieldset>
  );
}
