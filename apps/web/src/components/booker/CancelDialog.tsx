'use client';

import type { BookerItems } from '@tew-resident/shared/schemas/booker';
import { type ReactNode, useState } from 'react';
import type { z } from 'zod';

import { ConfirmDialog } from '@/components/admin/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { isUnauthenticated } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { readBookerItems } from './read-items';

export interface CancelDialogProps<Schema extends z.ZodType> {
  /** On the button and the dialog: "ยกเลิกการจองห้อง 301". */
  title: string;
  /** What will happen, in full. */
  children: ReactNode;
  path: `/api/${string}`;
  schema: Schema;
  /** After no answer: whether these items show it cancelled. */
  isCancelledIn: (items: BookerItems) => boolean;
  onCancelled: () => void;
  /** The item is not what this page shows, or the session has ended: read it again. */
  onStale: () => void;
}

/** A button that cancels a booking or a viewing of the booker, after asking (AC-12, AC-15). */
export function CancelDialog<Schema extends z.ZodType>({
  title,
  children,
  path,
  schema,
  isCancelledIn,
  onCancelled,
  onStale,
}: CancelDialogProps<Schema>) {
  const [isOpen, setOpen] = useState(false);
  const [hasFailed, setFailed] = useState(false);

  function close() {
    setOpen(false);
    // Such as a booking that was approved meanwhile. Not before the message has been read.
    if (hasFailed) onStale();
    setFailed(false);
  }
  async function cancel() {
    try {
      await sendOnce<unknown>(
        () => apiRequest('POST', path, { schema }),
        async () => isCancelledIn(await readBookerItems()) || undefined,
      );
    } catch (error) {
      if (!isUnauthenticated(error)) {
        setFailed(true);
        throw error;
      }
      setOpen(false);
      onStale();
      return;
    }
    setOpen(false);
    onCancelled();
  }

  return (
    <>
      <Button type="button" variant="secondary" className="w-full" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <ConfirmDialog
        isOpen={isOpen}
        title={`${title}?`}
        confirmLabel="ยืนยันการยกเลิก"
        closeLabel="ไม่ยกเลิก"
        onConfirm={cancel}
        onClose={close}
      >
        {children}
      </ConfirmDialog>
    </>
  );
}
