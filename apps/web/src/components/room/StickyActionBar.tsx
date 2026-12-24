import { MessageCircle, Phone } from 'lucide-react';
import Link from 'next/link';

import { bookHref, visitHref } from '@/components/floor-plan/PublicRoomLink';
import { buttonVariants } from '@/components/ui/button';
import type { RoomStatus } from '@/lib/api/public-types';
import { telHref } from '@/lib/contact';
import { cn } from '@/lib/utils';

export interface StickyActionBarProps {
  roomNumber: string;
  status: RoomStatus;
  phone: string | null;
  /** An https LINE URL (lineUrl() of the settings), or null. */
  lineUrl: string | null;
  /** `features.visitsEnabled` */
  visitsEnabled: boolean;
}

const iconLink =
  'flex h-12 w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-primary text-xs font-semibold text-primary hover:bg-primary-tint';

/**
 * The room page's bar at the bottom of a phone screen (AC-42, spec A5): call, LINE and
 * "จองห้องนี้" for an available room only, with "นัดดูห้อง" while the dorm takes viewings (AC-57); otherwise a way to the rooms that are free. Hidden from
 * 1024px, where the price card beside the page has the same actions. It sits above the iPhone
 * home indicator (safe area); while it is on the page, globals.css pads the end of <body> by its
 * height, so the footer is never under it.
 */
export function StickyActionBar({
  roomNumber,
  status,
  phone,
  lineUrl,
  visitsEnabled,
}: StickyActionBarProps) {
  const tel = telHref(phone);
  return (
    <div
      role="group"
      aria-label="จองและติดต่อ"
      data-sticky-action-bar=""
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgb(23_37_61/0.08)] lg:hidden"
    >
      <div className="mx-auto flex max-w-xl flex-wrap items-center gap-2">
        {tel ? (
          <a href={tel} aria-label={`โทร ${phone}`} className={iconLink}>
            <Phone aria-hidden="true" className="size-4" />
            โทร
          </a>
        ) : null}
        {lineUrl ? (
          <a
            href={lineUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="LINE (เปิดในแท็บใหม่)"
            className={iconLink}
          >
            <MessageCircle aria-hidden="true" className="size-4" />
            LINE
          </a>
        ) : null}
        {status === 'AVAILABLE' ? (
          <>
            {visitsEnabled ? (
              <Link
                href={visitHref(roomNumber)}
                prefetch={false}
                className={cn(buttonVariants({ variant: 'secondary' }), 'h-12 flex-1 px-2')}
              >
                นัดดูห้อง
              </Link>
            ) : null}
            <Link
              href={bookHref(roomNumber)}
              prefetch={false}
              className={cn(buttonVariants({ variant: 'cta' }), 'h-12 flex-1 px-2')}
            >
              จองห้องนี้
            </Link>
          </>
        ) : (
          <Link
            href="/rooms?available=1"
            className={cn(buttonVariants({ variant: 'primary' }), 'h-12 flex-1')}
          >
            ดูห้องว่างอื่น
          </Link>
        )}
      </div>
    </div>
  );
}
