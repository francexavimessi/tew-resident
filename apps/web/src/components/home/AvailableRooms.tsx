import Link from 'next/link';

import { RoomPhotoCard } from '@/components/room/RoomPhotoCard';
import type { PublicRoomCard } from '@/lib/api/public-types';

export interface AvailableRoomsProps {
  rooms: readonly PublicRoomCard[];
}

/**
 * A few free rooms on the home page, as the photo cards of /rooms, and the way to every room
 * (AC-34). Nothing when there are none: the hero already says how many rooms are free.
 */
export function AvailableRooms({ rooms }: AvailableRoomsProps) {
  if (rooms.length === 0) return null;
  return (
    <section aria-labelledby="available-rooms-heading">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="available-rooms-heading" className="text-xl font-semibold text-ink">
          ห้องว่างพร้อมจอง
        </h2>
        <Link
          href="/rooms"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          ดูห้องทั้งหมด
        </Link>
      </div>
      <ul role="list" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {rooms.map((room) => (
          <li key={room.number} className="min-w-0">
            <RoomPhotoCard room={room} />
          </li>
        ))}
      </ul>
    </section>
  );
}
