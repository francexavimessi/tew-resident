'use client';

import { CircleAlert, CircleCheck, X } from 'lucide-react';

import { cn } from '@/lib/utils';

export interface Notice {
  /** Empty: nothing to say. */
  message: string;
  /** It did not work, or not all of it. */
  isProblem?: boolean;
}
export const NO_NOTICE: Notice = { message: '' };

export interface ResultBarProps extends Notice {
  onDismiss: () => void;
}

/**
 * What the last action did. It stays until it is dismissed or replaced: nobody has to read against
 * a clock. Always render it, so that a screen reader notices when the text changes.
 */
export function ResultBar({ message, isProblem = false, onDismiss }: ResultBarProps) {
  const Icon = isProblem ? CircleAlert : CircleCheck;
  return (
    <div role="status">
      {message ? (
        <div
          className={cn(
            'flex items-center gap-2 rounded-xl border py-1 pr-1 pl-3 text-sm font-semibold shadow-[0_6px_24px_rgb(23_37_61/0.14)]',
            isProblem
              ? 'border-cta bg-surface text-ink'
              : 'border-status-available-border bg-status-available-bg text-status-available-ink',
          )}
        >
          <Icon aria-hidden="true" className={cn('size-4 shrink-0', isProblem && 'text-cta')} />
          <p className="min-w-0 flex-1 break-words">{message}</p>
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
