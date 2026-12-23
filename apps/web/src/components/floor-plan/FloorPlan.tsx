import type { ReactNode } from 'react';

import type { PublicFloor, PublicRoomCard } from '@/lib/api/public-types';

import { FloorSection } from './FloorSection';
import { PublicRoomLink } from './PublicRoomLink';

export interface FloorPlanProps<Room extends PublicRoomCard> {
  /** In display order: the API sends the top floor first. */
  floors: readonly PublicFloor<Room>[];
  /** Defaults to a link to the room page; /admin/rooms passes a button that opens its menu. */
  renderRoom?: (room: Room) => ReactNode;
  /** e.g. "ยังไม่มีห้องว่างในชั้นนี้" or "ไม่มีห้องที่ตรงกับตัวกรองในชั้นนี้" */
  emptyFloorText: string;
}

const publicRoomLink = (room: PublicRoomCard) => <PublicRoomLink room={room} />;

/**
 * Rooms by floor, like the building: one section per floor with a grid that wraps on its own
 * (3 columns on a phone, 5 on a tablet, 10 on a desktop), so any number of rooms fits (AC-30).
 * No hooks: it renders on the server and works without JavaScript.
 */
export function FloorPlan<Room extends PublicRoomCard>({
  floors,
  renderRoom = publicRoomLink,
  emptyFloorText,
}: FloorPlanProps<Room>) {
  return (
    <div className="space-y-6">
      {floors.map((floor) => (
        <FloorSection key={floor.number} floor={floor} emptyText={emptyFloorText}>
          <ul role="list" className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-10">
            {floor.rooms.map((room) => (
              <li key={room.number} className="min-w-0">
                {renderRoom(room)}
              </li>
            ))}
          </ul>
        </FloorSection>
      ))}
    </div>
  );
}
