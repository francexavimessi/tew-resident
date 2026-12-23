import { formatBaht } from '@tew-resident/shared/money';
import Image from 'next/image';
import Link from 'next/link';

import { bookHref } from '@/components/floor-plan/PublicRoomLink';
import { buttonVariants } from '@/components/ui/button';
import type { PublicRoomCard } from '@/lib/api/public-types';

export interface AlternativeRoomsProps {
  rooms: readonly PublicRoomCard[];
  /** Books on this page. Without it each room is a link to its own booking form. */
  onChoose?: (room: PublicRoomCard) => void;
}

const cardClass =
  'flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 text-left hover:border-primary hover:bg-primary-tint';

function RoomCard({ room }: { room: PublicRoomCard }) {
  return (
    <>
      <span className="relative aspect-4/3 w-24 shrink-0 overflow-hidden rounded-xl bg-primary-tint">
        <Image src={room.cover.src} alt="" fill sizes="96px" className="object-cover" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-primary">จองห้อง {room.number}</span>
        <span className="block text-sm text-ink">
          {room.typeName} · {formatBaht(room.rentSatang)}/เดือน
        </span>
        <span className="block text-xs text-ink-muted">
          เข้าอยู่วันแรก {formatBaht(room.moveInTotalSatang)}
        </span>
      </span>
    </>
  );
}

/** Free rooms to book instead of one that was taken, and a way to all of them. */
export function AlternativeRooms({ rooms, onChoose }: AlternativeRoomsProps) {
  return (
    <div className="space-y-3">
      {rooms.length > 0 ? (
        <ul role="list" aria-label="ห้องอื่นที่ยังว่าง" className="space-y-2">
          {rooms.map((room) => (
            <li key={room.number}>
              {onChoose ? (
                <button type="button" className={cardClass} onClick={() => onChoose(room)}>
                  <RoomCard room={room} />
                </button>
              ) : (
                <Link href={bookHref(room.number)} prefetch={false} className={cardClass}>
                  <RoomCard room={room} />
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <Link href="/rooms?available=1" className={buttonVariants({ variant: 'secondary' })}>
        ดูห้องว่างทั้งหมด
      </Link>
    </div>
  );
}
