'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { MAIN_CONTENT_ID } from '@/components/layout/SkipLink';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { guardBack } from '@/lib/back-guard';
import { createFormChanges } from '@/lib/form-changes';
import { isGoingAway } from '@/lib/going-away';

/** What the content of a dialog can ask of it. Outside a dialog there is nothing to ask. */
interface DialogControls {
  /** `id`: of the one who warns. */
  setWarning: (id: string, warning: string | null) => void;
  keepEscape: (isKept: boolean) => void;
  /** A step has begun: its fields are as nobody has changed them yet. */
  onStep: () => void;
}
const DialogControlsContext = createContext<DialogControls>({
  setWarning: () => undefined,
  keepEscape: () => undefined,
  onStep: () => undefined,
});

/** For useCloseGuard, where something typed is kept that is in no field at the moment. */
export const UNSAVED = 'สิ่งที่กรอกหรือแก้ไว้จะหายไป ถ้าปิดตอนนี้';

/**
 * While `warning` is not null the dialog does not close at once: it says what will become of the
 * work that is going on, and asks. A form that was changed needs no guard: the dialog sees that.
 */
export function useCloseGuard(warning: string | null): void {
  const { setWarning } = useContext(DialogControlsContext);
  const id = useId();
  useEffect(() => {
    if (warning === null) return;
    setWarning(id, warning);
    return () => setWarning(id, null);
  }, [setWarning, id, warning]);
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
 * the focus goes back to where it was, or to the main content.
 *
 * Escape, the button, Back and leaving the site ask first when a field of a form in it was changed,
 * or when useCloseGuard says that closing would cut some work short. A form that has been saved
 * closes the dialog, or gives way to another step, without a question.
 */
export function AdminDialog({ isOpen, onClose, children }: AdminDialogProps) {
  const opener = useRef<Element | null>(null);
  // Before AdminDialogTitle moves the focus.
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);

  const [warnings, setWarnings] = useState<ReadonlyMap<string, string>>(new Map());
  const [question, setQuestion] = useState<Question | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const [changes] = useState(createFormChanges);
  /** This page in the history. After Back it is too late to ask for it. */
  const here = useRef<{ state: unknown; href: string; path: string } | null>(null);
  const look = useCallback(() => {
    if (content.current) changes.look(content.current);
    const { href, pathname } = window.location;
    here.current = { state: window.history.state, href, path: pathname };
  }, [changes]);
  const isEscapeKept = useRef(false);
  const controls = useMemo(
    (): DialogControls => ({
      setWarning: (id, warning) => {
        setWarnings((before) => {
          const after = new Map(before);
          if (warning === null) after.delete(id);
          else after.set(id, warning);
          return after;
        });
        // The work is done.
        if (warning === null) setQuestion(null);
      },
      keepEscape: (isKept) => {
        isEscapeKept.current = isKept;
      },
      onStep: look,
    }),
    [look],
  );

  const warning = [...warnings.values()].at(-1);
  /** What closing would cost now, if anything. */
  const costs = (): string | null => {
    if (warning !== undefined) return warning;
    return content.current && changes.isAny(content.current) ? UNSAVED : null;
  };
  const holdUnload = useEffectEvent((event: BeforeUnloadEvent) => {
    if (!isGoingAway() && costs() !== null) event.preventDefault();
  });
  const holdBack = useEffectEvent((): boolean => {
    const page = here.current;
    const text = costs();
    if (page === null || text === null) return false;
    const leavesPage = window.location.pathname !== page.path;
    window.history.pushState(page.state, '', page.href);
    setQuestion({ text, back: leavesPage ? 'page' : 'dialog' });
    return true;
  });
  const isLeaving = useRef(false);
  useEffect(() => {
    if (!isOpen) return;
    isLeaving.current = false;
    const endBackGuard = guardBack(() => !isLeaving.current && holdBack());
    const onUnload = (event: BeforeUnloadEvent) => holdUnload(event);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      endBackGuard();
      window.removeEventListener('beforeunload', onUnload);
      setQuestion(null);
    };
  }, [isOpen]);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open) return;
        const text = costs();
        if (text === null) onClose();
        else setQuestion({ text, back: null });
      }}
    >
      <DialogContent
        ref={content}
        aria-describedby={undefined}
        className="sm:w-[min(36rem,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onFocusCapture={look}
        onPointerDownCapture={look}
        onKeyDownCapture={look}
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
        {question ? (
          <CloseQuestion
            {...question}
            onStay={() => {
              setQuestion(null);
              content.current?.focus({ preventScroll: true });
            }}
            onLeave={() => {
              setQuestion(null);
              isLeaving.current = true;
              onClose();
              if (question.back !== null) window.history.back();
            }}
          />
        ) : null}
        <DialogControlsContext value={controls}>{children}</DialogControlsContext>
      </DialogContent>
    </Dialog>
  );
}

interface Question {
  /** What it would cost. */
  text: string;
  /** Back was pressed, and leads to another page or only out of the dialog. */
  back: 'page' | 'dialog' | null;
}

function CloseQuestion({
  text,
  back,
  onStay,
  onLeave,
}: Question & {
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
        {text === UNSAVED ? 'มีข้อมูลที่ยังไม่ได้บันทึก' : 'งานยังไม่เสร็จ'}
      </p>
      <p id={`${id}-text`}>{text}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onStay}>
          ทำต่อ
        </Button>
        <Button type="button" variant="secondary" onClick={onLeave}>
          {back === 'page' ? 'ออกจากหน้านี้' : 'ปิดเลย'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Names the dialog, and moves the focus to the dialog itself whenever a new step begins: a screen
 * reader reads the name, a phone shows no keyboard, and no button is one Enter away. It stays in
 * view within its parent: put it directly in the element around the whole step.
 */
export function AdminDialogTitle({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  const { onStep } = useContext(DialogControlsContext);
  useEffect(() => {
    onStep();
    title.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  }, [children, onStep]);
  return (
    <DialogTitle
      ref={title}
      // Over the padding of DialogContent, from which `top` counts: nothing may show above it while
      // the rest scrolls.
      className="sticky -top-2.5 z-10 -mx-4 -mt-2.5 bg-surface pt-3.5 pr-14 pb-1 pl-4 text-xl font-semibold text-ink"
    >
      {children}
    </DialogTitle>
  );
}
