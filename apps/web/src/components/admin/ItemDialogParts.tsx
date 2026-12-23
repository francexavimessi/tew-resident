'use client';

import { type ComponentProps, type ReactNode, useId, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { LoadingState } from '@/components/states/LoadingState';
import { Button } from '@/components/ui/button';
import type { ApiError } from '@/lib/api/error';

import { AdminDialogTitle, useCloseGuard } from './AdminDialog';
import { ConfirmStep } from './ConfirmDialog';

/** The dialog of an item (useItem) while there is no item: it is being read, or cannot be. */
export function NoItem({
  title,
  error,
  onRetry,
  children,
}: {
  title: string;
  error: ApiError | null;
  onRetry: () => void;
  /** What has to be said all the same. */
  children?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{title}</AdminDialogTitle>
      {children}
      {error ? (
        <>
          <FormError error={error} />
          <Button type="button" variant="secondary" onClick={onRetry}>
            ลองใหม่
          </Button>
        </>
      ) : (
        <LoadingState />
      )}
    </div>
  );
}

export function DialogSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-semibold text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * What can be done with the item: always in view at the bottom of the dialog, over its padding
 * (see DialogContent), so that nothing shows below it.
 */
export function DialogActions({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(-1.25rem-env(safe-area-inset-bottom))] -mx-4 -mb-[calc(1.25rem+env(safe-area-inset-bottom))] flex flex-wrap gap-2 border-t border-line bg-surface px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] *:flex-1 sm:-bottom-5 sm:-mb-5 sm:pb-5">
      {children}
    </div>
  );
}

/**
 * A ConfirmStep that cannot be left by accident while it is being done: "back" waits, and closing
 * asks first.
 */
export function ConfirmAction({ onConfirm, onClose, ...step }: ComponentProps<typeof ConfirmStep>) {
  const [isBusy, setBusy] = useState(false);
  useCloseGuard(isBusy ? 'กำลังบันทึกอยู่ ถ้าปิดตอนนี้อาจไม่เห็นว่าสำเร็จหรือไม่' : null);
  return (
    <ConfirmStep
      {...step}
      onClose={() => {
        if (!isBusy) onClose();
      }}
      onConfirm={async () => {
        setBusy(true);
        try {
          await onConfirm();
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
