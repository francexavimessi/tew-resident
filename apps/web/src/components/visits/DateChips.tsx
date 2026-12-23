'use client';

import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { dayName, shortDate, type SlotDay } from '@/lib/visit-options';

import { ChoiceTile } from './ChoiceTile';

/** Today and two weeks after it: all that the dorm offers unless it changes that. */
const FIRST_DAYS = 15;

export interface DateChipsProps {
  /** Only days with viewings. */
  days: readonly SlotDay[];
  today: string;
  value: string | undefined;
  onChange: (day: string) => void;
  label?: string;
}

/** The day of a viewing (AC-54). */
export function DateChips({ days, today, value, onChange, label = 'วันที่อยากมาดู' }: DateChipsProps) {
  const id = useId();
  const [isWhole, setWhole] = useState(false);
  const isLater = days.findIndex(({ day }) => day === value) >= FIRST_DAYS;
  const shown = isWhole || isLater ? days : days.slice(0, FIRST_DAYS);
  return (
    <div>
      <p id={id} className="mb-1 text-sm font-semibold text-ink">
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-2"
      >
        {shown.map(({ day, isFull }) => (
          <ChoiceTile
            key={day}
            name="visitDay"
            value={day}
            isChecked={day === value}
            isDisabled={isFull}
            onChoose={() => onChange(day)}
          >
            <span className="text-xs">{dayName(day, today)}</span>{' '}
            <span className="text-sm font-semibold whitespace-nowrap">{shortDate(day)}</span>{' '}
            {isFull ? <span className="text-xs">เต็ม</span> : null}
          </ChoiceTile>
        ))}
      </div>
      {shown.length < days.length ? (
        <Button type="button" variant="ghost" className="-ml-5" onClick={() => setWhole(true)}>
          ดูวันถัดไป
        </Button>
      ) : null}
    </div>
  );
}
