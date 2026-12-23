'use client';

import { CircleCheck, X } from 'lucide-react';

export interface ResultBarProps {
  /** Empty: nothing to say. */
  message: string;
  onDismiss: () => void;
}

/**
 * What the last action did. It stays until it is dismissed or replaced: nobody has to read against
 * a clock. Always render it, so that a screen reader notices when the text changes.
 */
export function ResultBar({ message, onDismiss }: ResultBarProps) {
  return (
    <div role="status">
      {message ? (
        <div className="flex items-center gap-2 rounded-xl border border-status-available-border bg-status-available-bg py-1 pr-1 pl-3 text-sm font-semibold text-status-available-ink shadow-[0_6px_24px_rgb(23_37_61/0.14)]">
          <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">{message}</p>
          <button
            type="button"
            onClick={onDismiss}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg"
          >
            <X aria-hidden="true" className="size-4" />
            <span className="sr-only">ปิดข้อความ</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
