import { FloorSection } from '@/components/floor-plan/FloorSection';
import { PublicRoomLink } from '@/components/floor-plan/PublicRoomLink';
import type { PublicFloor } from '@/lib/api/public-types';

import { RoomPhotoCard } from './RoomPhotoCard';

export interface RoomPhotoGridProps {
  /** In display order: the API sends the top floor first. */
  floors: readonly PublicFloor[];
  emptyFloorText: string;
}

/**
 * The photo view of /rooms (AC-41): the same floor sections and counts as the floor plan, with
 * available rooms as photo cards. Other rooms collapse to one line each (spec §7) that still
 * shows number, type, rent and status, and links to the room page.
 */
export function RoomPhotoGrid({ floors, emptyFloorText }: RoomPhotoGridProps) {
  const firstCard = floors.flatMap((f) => f.rooms).find((r) => r.status === 'AVAILABLE');

  return (
    <div className="space-y-8">
      {floors.map((floor) => {
        const available = floor.rooms.filter((r) => r.status === 'AVAILABLE');
        const others = floor.rooms.filter((r) => r.status !== 'AVAILABLE');
        const othersId = `floor-${floor.number}-unavailable`;

        return (
          <FloorSection key={floor.number} floor={floor} emptyText={emptyFloorText}>
            {available.length > 0 ? (
              <ul role="list" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {available.map((room) => (
                  <li key={room.number} className="min-w-0">
                    <RoomPhotoCard room={room} preload={room === firstCard} />
                  </li>
                ))}
              </ul>
            ) : null}

            {others.length > 0 ? (
              <div className="mt-3.5 overflow-hidden rounded-xl border border-line bg-surface">
                <p id={othersId} className="px-3 pt-2.5 pb-1 text-sm text-ink-muted">
                  ห้องที่จองไม่ได้ตอนนี้ · {others.length} ห้อง
                </p>
                <ul role="list" aria-labelledby={othersId} className="divide-y divide-line">
                  {others.map((room) => (
                    <li key={room.number}>
                      <PublicRoomLink room={room} layout="row" />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </FloorSection>
        );
      })}
    </div>
  );
}
