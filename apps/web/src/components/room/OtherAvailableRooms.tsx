import { formatBaht } from '@tew-resident/shared/money';
import Image from 'next/image';
import Link from 'next/link';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import type { PublicRoomCard } from '@/lib/api/public-types';

export interface OtherAvailableRoomsProps {
  rooms: readonly PublicRoomCard[];
}

/** "ห้องอื่นที่ยังว่าง" (spec §7) at the end of the room page. Nothing when there are none. */
export function OtherAvailableRooms({ rooms }: OtherAvailableRoomsProps) {
  if (rooms.length === 0) return null;
  return (
    <section aria-labelledby="other-rooms-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="other-rooms-heading" className="text-xl font-semibold text-ink">
          ห้องอื่นที่ยังว่าง
        </h2>
        <Link
          href="/rooms?available=1"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          ดูห้องว่างทั้งหมด
        </Link>
      </div>
      <ul role="list" className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {rooms.map((room) => (
          <li key={room.number}>
            <Link
              href={roomHref(room.number)}
              className="flex gap-3 rounded-2xl bg-surface p-2.5 hover:shadow-md max-sm:flex-wrap sm:flex-col"
            >
              <span className="relative aspect-4/3 w-28 shrink-0 overflow-hidden rounded-xl bg-primary-tint sm:w-full">
                <Image
                  src={room.cover.src}
                  alt={room.cover.alt}
                  fill
                  sizes="(min-width: 640px) 33vw, 112px"
                  className="object-cover"
                />
              </span>
              <span className="flex min-w-0 flex-col justify-center max-sm:flex-1 max-sm:basis-32">
                <span className="font-semibold text-ink">
                  ห้อง {room.number} · {room.typeName}
                </span>
                <span className="text-sm text-ink-muted">{formatBaht(room.rentSatang)}/เดือน</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
