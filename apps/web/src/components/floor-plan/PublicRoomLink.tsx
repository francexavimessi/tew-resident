import Link from 'next/link';

import type { PublicRoomCard } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

import { RoomCardBody, roomTileClassName } from './RoomCardBody';

export function roomHref(roomNumber: string): string {
  return `/rooms/${encodeURIComponent(roomNumber)}`;
}

/** The booking page of a room (P1: a placeholder, T9; P2: the booking form, T29). */
export function bookHref(roomNumber: string): string {
  return `${roomHref(roomNumber)}/book`;
}

export interface PublicRoomLinkProps {
  room: PublicRoomCard;
  layout?: 'tile' | 'row';
}

/**
 * The public floor plan's room: a link to the room page, for every status (rooms that are not
 * available can still be viewed). Its name is its text, status word included, so it holds what a
 * sighted user reads on it (WCAG 2.5.3); see RoomCardBody.
 */
export function PublicRoomLink({ room, layout = 'tile' }: PublicRoomLinkProps) {
  return (
    <Link
      href={roomHref(room.number)}
      // ~50 room links per page: do not prefetch them all.
      prefetch={false}
      className={
        layout === 'tile'
          ? roomTileClassName(room.status)
          : cn('flex min-h-11 items-center px-3 py-2 hover:bg-ground')
      }
    >
      <RoomCardBody room={room} layout={layout} />
    </Link>
  );
}
