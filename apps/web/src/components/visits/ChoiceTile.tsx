import type { ReactNode } from 'react';

export interface ChoiceTileProps {
  /** Radios of one group share it. */
  name: string;
  value: string;
  isChecked: boolean;
  isDisabled: boolean;
  onChoose: () => void;
  /** Also the accessible name. */
  children: ReactNode;
}

/** One radio button as a tile, for a day or a time. The input lies over all of it. */
export function ChoiceTile({
  name,
  value,
  isChecked,
  isDisabled,
  onChoose,
  children,
}: ChoiceTileProps) {
  return (
    <label className="relative flex min-h-14 flex-col items-center justify-center rounded-xl border border-control-border bg-surface px-1 py-1.5 text-center text-ink has-checked:border-primary has-checked:bg-primary has-checked:text-white has-disabled:border-line has-disabled:bg-ground has-disabled:text-ink-muted">
      <input
        type="radio"
        name={name}
        value={value}
        checked={isChecked}
        disabled={isDisabled}
        onChange={onChoose}
        className="absolute inset-0 size-full cursor-pointer appearance-none rounded-xl disabled:cursor-default"
      />
      {children}
    </label>
  );
}
