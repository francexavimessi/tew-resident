import { formatBaht } from '@tew-resident/shared/money';
import { ROOM_STATUS_LABEL_TH, type RoomStatus } from '@tew-resident/shared/room-status';

import { ROOM_STATUS_SURFACE, RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

/**
 * Accessible name of a link that shows none of these words itself (the photo card's cover link):
 * "ห้อง 301 แอร์ 4,500 บาทต่อเดือน สถานะ ว่าง". Floor-plan tiles and rows are named by their text.
 */
export function roomLabel(room: PublicRoomCard): string {
  return `ห้อง ${room.number} ${room.typeName} ${formatBaht(room.rentSatang)}ต่อเดือน สถานะ ${ROOM_STATUS_LABEL_TH[room.status]}`;
}

/**
 * Classes for the control that wraps a tile (a link on /rooms, a button on /admin/rooms):
 * the status colours, and a minimum size that fits 3 columns at 360px.
 */
export function roomTileClassName(status: RoomStatus): string {
  return cn(
    'flex h-full min-h-[5.25rem] w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 text-center transition-shadow hover:shadow-md',
    ROOM_STATUS_SURFACE[status],
  );
}

export interface RoomCardBodyProps {
  room: PublicRoomCard;
  /** `tile`: a floor-plan cell. `row`: one line, for rooms collapsed in the photo view. */
  layout?: 'tile' | 'row';
}

/**
 * Room number, status (icon + word), type and monthly rent. Only phrasing elements, so it can
 * sit inside a link or a button.
 */
export function RoomCardBody({ room, layout = 'tile' }: RoomCardBodyProps) {
  if (layout === 'row') {
    return (
      // The {' '} between the parts are not drawn in a flex row; they keep the words of the
      // link's name apart.
      <span className="flex w-full min-w-0 items-center gap-2 text-sm text-ink">
        <span className="shrink-0 font-semibold">ห้อง {room.number}</span>{' '}
        <span className="min-w-0 flex-1 truncate">{room.typeName}</span>{' '}
        <span className="shrink-0">
          {formatBaht(room.rentSatang)}
          <span className="text-ink-muted">/เดือน</span>
        </span>{' '}
        <RoomStatusBadge status={room.status} className="shrink-0" />
      </span>
    );
  }

  // The tile is named by its text (WCAG 2.5.3 "label in name"): what it shows, in order, with
  // "ห้อง" and "ต่อเดือน" for screen readers only: "ห้อง 301 ว่าง แอร์ 4,500 บาทต่อเดือน".
  return (
    <span className="flex w-full min-w-0 flex-col items-center gap-0.5 text-ink">
      <span className="text-base leading-tight font-semibold">
        <span className="sr-only">ห้อง</span> {room.number}
      </span>{' '}
      <RoomStatusBadge status={room.status} variant="plain" />{' '}
      <span className="w-full truncate text-xs">{room.typeName}</span>{' '}
      <span className="text-xs font-semibold">
        {formatBaht(room.rentSatang)}
        <span className="sr-only">ต่อเดือน</span>
      </span>
    </span>
  );
}
