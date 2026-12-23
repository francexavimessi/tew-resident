'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import Image from 'next/image';
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { GalleryItem } from '@/lib/api/public-types';

const SWIPE_PX = 50;

export interface GalleryLightboxProps {
  /** The pictures of `children`, in the same order as their `data-gallery-index`. */
  items: readonly GalleryItem[];
  /** The server-rendered gallery (RoomGallery); its links stay links. */
  children: ReactNode;
}

/**
 * Full-screen picture viewer (AC-42), as progressive enhancement of RoomGallery: without
 * JavaScript a picture's link opens the full-size file. With it, a plain click or Enter on a link
 * with `data-gallery-index` opens a Radix Dialog (focus trap, Esc) with previous/next buttons,
 * ←/→ and a swipe, wrapping at the ends. Focus goes back to the picture that was opened.
 */
export function GalleryLightbox({ items, children }: GalleryLightboxProps) {
  const [index, setIndex] = useState<number | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const swipeFrom = useRef<number | null>(null);
  const total = items.length;
  const item = index === null ? undefined : items[index];

  // Capture phase, so it runs before any click handler on the link itself.
  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLElement>('a[data-gallery-index]');
    if (!link || !event.currentTarget.contains(link)) return;
    const opened = Number(link.dataset.galleryIndex);
    if (!Number.isInteger(opened) || !items[opened]) return;

    event.preventDefault();
    trigger.current = link;
    setIndex(opened);
  }

  function go(step: number) {
    setIndex((current) => (current === null ? current : (current + step + total) % total));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const from = swipeFrom.current;
    swipeFrom.current = null;
    if (from === null) return;
    const moved = event.clientX - from;
    if (Math.abs(moved) >= SWIPE_PX) go(moved < 0 ? 1 : -1);
  }

  return (
    <div onClickCapture={onClickCapture}>
      {children}
      <Dialog
        open={item !== undefined}
        onOpenChange={(open) => {
          if (!open) setIndex(null);
        }}
      >
        {item && index !== null ? (
          <DialogContent
            variant="fullscreen"
            onKeyDown={onKeyDown}
            onCloseAutoFocus={(event) => {
              // Radix returns focus to a Dialog.Trigger; here the trigger is the picture's link.
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <DialogTitle className="sr-only">{`รูปที่ ${index + 1} จาก ${total}`}</DialogTitle>
            <DialogDescription className="sr-only">{item.alt}</DialogDescription>
            <p aria-hidden="true" className="px-4 pt-4 pb-2 text-sm text-white/85">
              {`${index + 1} / ${total}`}
            </p>
            <div
              className="relative min-h-0 flex-1 touch-pan-y"
              onPointerDown={(event) => {
                swipeFrom.current = event.clientX;
              }}
              onPointerUp={onPointerUp}
              onPointerCancel={() => {
                swipeFrom.current = null;
              }}
            >
              <Image
                key={item.src}
                src={item.src}
                alt={item.alt}
                fill
                sizes="100vw"
                className="object-contain"
              />
            </div>
            <div className="flex items-center gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {total > 1 ? (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  className="flex size-12 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                >
                  <ChevronLeft aria-hidden="true" className="size-6" />
                  <span className="sr-only">รูปก่อนหน้า</span>
                </button>
              ) : null}
              <p className="min-w-0 flex-1 text-center text-sm text-white/85">
                {item.caption ?? ''}
              </p>
              {total > 1 ? (
                <button
                  type="button"
                  onClick={() => go(1)}
                  className="flex size-12 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                >
                  <ChevronRight aria-hidden="true" className="size-6" />
                  <span className="sr-only">รูปถัดไป</span>
                </button>
              ) : null}
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
