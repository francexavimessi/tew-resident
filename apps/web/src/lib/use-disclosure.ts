'use client';

import { type FocusEvent, type KeyboardEvent, type RefObject, useEffect, useState } from 'react';

/**
 * A button that shows a panel below it, such as the user menu and the bell. It closes with Escape,
 * which gives the focus back to the button, with a press elsewhere, and when the focus leaves.
 * Spread `rootProps` on the element around both.
 */
export function useDisclosure(
  root: RefObject<HTMLElement | null>,
  button: RefObject<HTMLButtonElement | null>,
) {
  const [isOpen, setOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isOpen, root]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !isOpen) return;
    setOpen(false);
    button.current?.focus();
  }

  function onBlur(event: FocusEvent) {
    // No relatedTarget: the window lost the focus, or a tap on something that takes none.
    if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
  }

  return { isOpen, setOpen, rootProps: { onKeyDown, onBlur } };
}
