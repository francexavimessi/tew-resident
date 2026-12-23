'use client';

import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { useSecondsLeft } from '@/lib/use-seconds-left';
import { waitText } from '@/lib/wait-text';

export interface ResendButtonProps {
  /** Milliseconds, by the clock of this device. */
  availableAt: number;
  onResend: () => void;
  isBusy: boolean;
}

/** "ขอรหัสใหม่", once the wait is over. It only looks disabled before, so it keeps the focus. */
export function ResendButton({ availableAt, onResend, isBusy }: ResendButtonProps) {
  const hintId = useId();
  const left = useSecondsLeft(availableAt);
  const isWaiting = left > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        variant="secondary"
        aria-disabled={isWaiting || isBusy || undefined}
        aria-describedby={isWaiting ? hintId : undefined}
        className="aria-disabled:cursor-default aria-disabled:opacity-60"
        onClick={() => {
          if (!isWaiting && !isBusy) onResend();
        }}
      >
        {isBusy ? 'กำลังส่งรหัส…' : 'ขอรหัสใหม่'}
      </Button>
      {isWaiting ? (
        <span id={hintId} className="text-sm text-ink-muted tabular-nums">
          ขอใหม่ได้ในอีก {waitText(left)}
        </span>
      ) : null}
    </div>
  );
}
