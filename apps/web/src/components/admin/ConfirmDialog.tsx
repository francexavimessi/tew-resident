'use client';

import { type ReactNode, useRef, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { type ApiError, toApiError } from '@/lib/api/error';

import { AdminDialog, AdminDialogTitle } from './AdminDialog';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  /** What will happen, in full. */
  children: ReactNode;
  /** The action itself, e.g. "กู้คืน", never just "ตกลง". */
  confirmLabel: string;
  /** "ยกเลิก" says the opposite when the action itself cancels something. */
  closeLabel?: string;
  /** Closes the dialog itself when it has worked; what it throws is shown, and the dialog stays. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /** Says more about an error than its own message. */
  explain?: (error: ApiError) => ReactNode;
}

/** Asks before one action. For removing rooms and floors there is RemoveRoomsDialog. */
export function ConfirmDialog({ isOpen, onClose, ...content }: ConfirmDialogProps) {
  return (
    <AdminDialog isOpen={isOpen} onClose={onClose}>
      <ConfirmStep {...content} onClose={onClose} />
    </AdminDialog>
  );
}

/** The same question as one step of an AdminDialog that is open already. */
export function ConfirmStep({
  title,
  children,
  confirmLabel,
  closeLabel = 'ยกเลิก',
  onConfirm,
  onClose,
  explain,
}: Omit<ConfirmDialogProps, 'isOpen'>) {
  const [error, setError] = useState<ApiError | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isRunning = useRef(false);

  async function confirm() {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (failure) {
      setError(toApiError(failure));
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }

  const explanation = error && explain?.(error);
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{title}</AdminDialogTitle>
      <div className="space-y-2 text-ink">{children}</div>
      {explanation ? (
        <div role="alert" className="rounded-xl border-2 border-cta px-3 py-2.5 text-sm text-ink">
          {explanation}
        </div>
      ) : (
        <FormError error={error} />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          {closeLabel}
        </Button>
        <Button
          type="button"
          aria-disabled={isBusy || undefined}
          className="aria-disabled:opacity-60"
          onClick={() => void confirm()}
        >
          {isBusy ? 'กำลังดำเนินการ…' : confirmLabel}
        </Button>
      </div>
    </div>
  );
}
