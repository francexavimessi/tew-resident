'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

// shadcn/ui Dialog on Radix, restyled for the palette. Radix gives the focus trap, Esc, the
// scroll lock and the dialog role; `variant` picks the shape: a bottom sheet on a phone (a card
// in the middle from 640px), a full-screen viewer, or the menu at the left edge.

const Dialog = DialogPrimitive.Root;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;
const DialogClose = DialogPrimitive.Close;
const DialogTrigger = DialogPrimitive.Trigger;

const contentVariants = cva('fixed z-50 outline-none', {
  variants: {
    variant: {
      sheet:
        'inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-[20px] bg-surface px-4 pt-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-ink shadow-[0_-6px_24px_rgb(23_37_61/0.14)] sm:inset-x-auto sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:w-[min(28rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[20px] sm:pb-5',
      fullscreen: 'inset-0 flex flex-col bg-black text-white',
      drawer: 'inset-y-0 left-0 w-[min(18rem,85vw)] overflow-y-auto bg-sidebar text-white',
    },
  },
  defaultVariants: { variant: 'sheet' },
});

function DialogContent({
  className,
  variant,
  children,
  closeLabel = 'ปิด',
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> &
  VariantProps<typeof contentVariants> & { closeLabel?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn('fixed inset-0 z-50', variant === 'fullscreen' ? 'bg-black' : 'bg-black/45')}
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(contentVariants({ variant }), className)}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className={cn(
            'absolute top-2 right-2 flex size-11 items-center justify-center rounded-full',
            variant === 'fullscreen' || variant === 'drawer'
              ? 'bg-white/15 text-white hover:bg-white/25'
              : 'text-ink hover:bg-primary-tint',
          )}
        >
          <X aria-hidden="true" className="size-5" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger };
