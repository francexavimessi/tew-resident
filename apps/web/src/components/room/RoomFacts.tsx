import { HighlightBadges } from '@/components/room/HighlightBadges';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import type { PublicRoomDetail } from '@/lib/api/public-types';

const sqm = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

export interface RoomFactsProps {
  room: PublicRoomDetail;
}

/**
 * Top of the room page (AC-3): "ห้อง 301" (the page's h1) with its status as icon + word, type,
 * size and floor, every highlight tag and the room type's description.
 */
export function RoomFacts({ room }: RoomFactsProps) {
  return (
    <header>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-[26px] leading-tight font-semibold text-ink md:text-[30px]">
          ห้อง {room.number}
        </h1>
        <RoomStatusBadge status={room.status} />
      </div>
      <p className="mt-1 text-ink-muted">
        {room.typeName} · {sqm.format(room.sizeSqm)} ตร.ม. · {room.floor.label}
      </p>
      <HighlightBadges tags={room.tags} max={room.tags.length} className="mt-3" />
      {room.typeDescription ? (
        <p className="mt-3 whitespace-pre-line text-ink">{room.typeDescription}</p>
      ) : null}
    </header>
  );
}
