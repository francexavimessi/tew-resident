'use client';

import { formatBaht } from '@tew-resident/shared/money';
import Image from 'next/image';
import Link from 'next/link';
import { type MouseEvent, type ReactNode, useMemo, useRef, useState } from 'react';

import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { PublicFloor, PublicRoomCard } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

import { bookHref, roomHref } from './PublicRoomLink';

const sqm = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

interface Entry {
  room: PublicRoomCard;
  floorLabel: string;
}

export interface RoomQuickViewProps {
  /** The floors shown in `children`, to find the room behind a tapped link. */
  floors: readonly PublicFloor[];
  /** The server-rendered floor plan; its room links stay links. */
  children: ReactNode;
}

/**
 * Floor-plan summary sheet (spec §7: "แตะห้องแล้วมีแผ่นสรุปพร้อมรูปปก ราคา ปุ่มจอง"), as
 * progressive enhancement. The floor plan stays a Server Component of plain links to the room
 * pages, which is all a browser without JavaScript gets (AC-34). This island listens for clicks on
 * those links and, for a plain click or Enter, opens a bottom sheet with the cover, number, type,
 * price and status, "ดูรายละเอียด", and "จองห้องนี้" for an available room only. A ctrl/cmd/shift
 * or middle click still opens the page as usual.
 */
export function RoomQuickView({ floors, children }: RoomQuickViewProps) {
  const byHref = useMemo(
    () =>
      new Map(
        floors.flatMap((floor) =>
          floor.rooms.map(
            (room) => [roomHref(room.number), { room, floorLabel: floor.label }] as const,
          ),
        ),
      ),
    [floors],
  );
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState<Entry | null>(null);
  const trigger = useRef<HTMLElement | null>(null);

  // Capture phase: next/link handles the click on the way back up and navigates unless the click
  // was already prevented, so this must see it first.
  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (!link || !event.currentTarget.contains(link)) return;
    const found = byHref.get(link.getAttribute('href') ?? '');
    if (!found) return;

    event.preventDefault();
    trigger.current = link;
    setEntry(found);
    setOpen(true);
  }

  return (
    // Keyboard users activate the same links with Enter, which is a click too.
    <div onClickCapture={onClickCapture}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        {entry ? (
          <DialogContent
            variant="sheet"
            onCloseAutoFocus={(event) => {
              // Radix returns focus to a Dialog.Trigger; here the trigger is the tapped link.
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <RoomSheetBody {...entry} />
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

function RoomSheetBody({ room, floorLabel }: Entry) {
  const available = room.status === 'AVAILABLE';
  return (
    <>
      <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
      <div className="flex gap-3 pr-10">
        <div className="relative h-[100px] w-[120px] shrink-0 overflow-hidden rounded-xl bg-primary-tint">
          <Image
            src={room.cover.src}
            alt={room.cover.alt}
            fill
            sizes="120px"
            className="object-cover"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <DialogTitle className="font-heading text-[19px] leading-tight font-semibold">
              ห้อง {room.number}
            </DialogTitle>
            <RoomStatusBadge status={room.status} />
          </div>
          <DialogDescription className="mt-0.5 text-[13px] text-ink-muted">
            {room.typeName} · {sqm.format(room.sizeSqm)} ตร.ม. · {floorLabel}
          </DialogDescription>
          <p className="mt-1.5">
            <span className="font-heading text-[22px] leading-none font-bold">
              {formatBaht(room.rentSatang)}
            </span>
            <span className="text-sm text-ink-muted">/เดือน</span>
          </p>
          <p className="text-xs text-ink-muted">เข้าอยู่วันแรก {formatBaht(room.moveInTotalSatang)}</p>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <Link
          href={roomHref(room.number)}
          prefetch={false}
          className={cn(buttonVariants({ variant: available ? 'secondary' : 'primary' }), 'flex-1')}
        >
          ดูรายละเอียด
        </Link>
        {available ? (
          <Link
            href={bookHref(room.number)}
            prefetch={false}
            className={cn(buttonVariants({ variant: 'cta' }), 'flex-1')}
          >
            จองห้องนี้
          </Link>
        ) : (
          <p className="flex h-11 flex-1 items-center justify-center rounded-xl bg-status-occupied-bg px-2 text-center text-sm text-status-occupied-ink">
            ห้องนี้จองไม่ได้ตอนนี้
          </p>
        )}
      </div>
    </>
  );
}
