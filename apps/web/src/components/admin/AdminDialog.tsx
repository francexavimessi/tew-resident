'use client';

import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';

import { MAIN_CONTENT_ID } from '@/components/layout/SkipLink';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

export interface AdminDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Starts with an AdminDialogTitle. Can change while it is open: one step after another. */
  children: ReactNode;
}

/**
 * A dialog of the back office: a sheet at the bottom of a phone, a card in the middle of a larger
 * screen. A press beside it does not close it, so nothing typed is lost by accident. When it closes
 * the focus goes back to where it was.
 */
export function AdminDialog({ isOpen, onClose, children }: AdminDialogProps) {
  const opener = useRef<Element | null>(null);
  // Before AdminDialogTitle moves the focus.
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        aria-describedby={undefined}
        className="sm:w-[min(36rem,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const from = opener.current;
          const isThere = from instanceof HTMLElement && from.isConnected && from !== document.body;
          (isThere ? from : document.getElementById(MAIN_CONTENT_ID))?.focus({
            preventScroll: true,
          });
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Names the dialog, and moves the focus to the dialog itself whenever a new step begins: a screen
 * reader reads the name, a phone shows no keyboard, and no button is one Enter away.
 */
export function AdminDialogTitle({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  }, [children]);
  return (
    <DialogTitle ref={title} className="pt-1 pr-10 text-xl font-semibold text-ink">
      {children}
    </DialogTitle>
  );
}
