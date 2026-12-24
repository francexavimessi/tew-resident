'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { MAIN_CONTENT_ID } from '@/components/layout/SkipLink';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

/** What the content of a dialog can ask of it. Outside a dialog there is nothing to ask. */
interface DialogControls {
  setWarning: (warning: string | null) => void;
  keepEscape: (isKept: boolean) => void;
}
const DialogControlsContext = createContext<DialogControls>({
  setWarning: () => undefined,
  keepEscape: () => undefined,
});

/**
 * While `warning` is not null the dialog does not close at once: it says what will become of the
 * work that is going on, and asks.
 */
export function useCloseGuard(warning: string | null): void {
  const { setWarning } = useContext(DialogControlsContext);
  useEffect(() => {
    setWarning(warning);
    return () => setWarning(null);
  }, [setWarning, warning]);
}

/** For something inside that ends with Escape itself: call it with true, and with false after. */
export const useKeepEscape = () => useContext(DialogControlsContext).keepEscape;

export interface AdminDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Starts with an AdminDialogTitle. Can change while it is open: one step after another. */
  children: ReactNode;
}

/**
 * A dialog of the back office: a sheet at the bottom of a phone, a card in the middle of a larger
 * screen. A press beside it does not close it, so nothing typed is lost by accident. When it closes
 * the focus goes back to where it was, or to the main content. See useCloseGuard for work that
 * closing would cut short.
 */
export function AdminDialog({ isOpen, onClose, children }: AdminDialogProps) {
  const opener = useRef<Element | null>(null);
  // Before AdminDialogTitle moves the focus.
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);

  const [warning, setWarning] = useState<string | null>(null);
  const [isAsking, setAsking] = useState(false);
  const isEscapeKept = useRef(false);
  const controls = useMemo(
    (): DialogControls => ({
      setWarning: (next) => {
        setWarning(next);
        if (next === null) setAsking(false);
      },
      keepEscape: (isKept) => {
        isEscapeKept.current = isKept;
      },
    }),
    [],
  );
  const content = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open) return;
        if (warning === null) onClose();
        else setAsking(true);
      }}
    >
      <DialogContent
        ref={content}
        aria-describedby={undefined}
        className="sm:w-[min(36rem,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (isEscapeKept.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const from = opener.current;
          if (from instanceof HTMLElement && from !== document.body) {
            from.focus({ preventScroll: true });
            // Not if it is gone, or hidden as in a menu that has closed.
            if (document.activeElement === from) return;
          }
          document.getElementById(MAIN_CONTENT_ID)?.focus({ preventScroll: true });
        }}
      >
        {isAsking && warning !== null ? (
          <CloseQuestion
            warning={warning}
            onStay={() => {
              setAsking(false);
              content.current?.focus({ preventScroll: true });
            }}
            onLeave={() => {
              setAsking(false);
              onClose();
            }}
          />
        ) : null}
        <DialogControlsContext value={controls}>{children}</DialogControlsContext>
      </DialogContent>
    </Dialog>
  );
}

function CloseQuestion({
  warning,
  onStay,
  onLeave,
}: {
  warning: string;
  onStay: () => void;
  onLeave: () => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      tabIndex={-1}
      className="sticky top-0 z-20 mt-1 mr-11 mb-3 space-y-2 rounded-xl border-2 border-cta bg-surface px-3 py-2.5 text-sm text-ink shadow-[0_6px_24px_rgb(23_37_61/0.14)] outline-none"
    >
      <p id={`${id}-title`} className="font-semibold">
        งานยังไม่เสร็จ
      </p>
      <p id={`${id}-text`}>{warning}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onStay}>
          ทำต่อ
        </Button>
        <Button type="button" variant="secondary" onClick={onLeave}>
          ปิดเลย
        </Button>
      </div>
    </div>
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
