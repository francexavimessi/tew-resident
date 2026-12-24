'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { guardBack } from '@/lib/back-guard';
import { guardLeaving } from '@/lib/leave-guard';
import { useLeaveWarning } from '@/lib/use-leave-warning';

import { ConfirmDialog } from './ConfirmDialog';

/** The link that would lead away from this page in this tab, if the press is on one. */
function wayOut(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download')) return null;
  if (link.target !== '' && link.target !== '_self') return null;
  const isHere =
    link.origin === window.location.origin && link.pathname === window.location.pathname;
  return isHere ? null : link.href;
}

/**
 * While `isActive`, asks before a link, Back, logging out (leave-guard.ts) or the browser itself
 * leaves the page and what was typed is lost. Moving within the page (its query) is free. Next has
 * no hook for this: the clicks are caught on `window`, before its links see them, and for Back there
 * is back-guard.ts.
 */
export function LeaveGuard({ isActive }: { isActive: boolean }) {
  const [leave, setLeave] = useState<(() => unknown) | null>(null);
  const [isLeaving, setLeaving] = useState(false);
  const isGuarding = isActive && !isLeaving;
  useLeaveWarning(isGuarding);

  /** This page in the history. After Back it is too late to ask for it. */
  const here = useRef<{ state: unknown; href: string; path: string } | null>(null);
  useEffect(() => {
    const { href, pathname } = window.location;
    here.current = { state: window.history.state, href, path: pathname };
  });

  useEffect(() => {
    if (!isGuarding) return;
    const onClick = (event: MouseEvent) => {
      const href = wayOut(event);
      if (href === null) return;
      event.preventDefault();
      event.stopPropagation();
      setLeave(() => () => window.location.assign(href));
    };
    const onPopState = (event: PopStateEvent) => {
      const page = here.current;
      if (page === null || window.location.pathname === page.path) return;
      event.stopImmediatePropagation();
      window.history.pushState(page.state, '', page.href);
      setLeave(() => () => window.history.back());
    };
    window.addEventListener('click', onClick, true);
    const endBackGuard = guardBack(onPopState);
    const endLeaveGuard = guardLeaving((next) => setLeave(() => next));
    return () => {
      window.removeEventListener('click', onClick, true);
      endBackGuard();
      endLeaveGuard();
    };
  }, [isGuarding]);

  return (
    <ConfirmDialog
      isOpen={leave !== null}
      title="มีข้อมูลที่ยังไม่ได้บันทึก"
      confirmLabel="ออกโดยไม่บันทึก"
      closeLabel="อยู่หน้านี้ต่อ"
      onClose={() => {
        // Too late to stay once it has begun.
        if (!isLeaving) setLeave(null);
      }}
      onConfirm={async () => {
        // Takes the listeners away first.
        flushSync(() => setLeaving(true));
        try {
          await leave?.();
        } catch (error) {
          setLeaving(false);
          throw error;
        }
        setLeave(null);
      }}
    >
      <p>ถ้าออกจากหน้านี้ตอนนี้ สิ่งที่แก้ไว้จะหายไป</p>
    </ConfirmDialog>
  );
}
