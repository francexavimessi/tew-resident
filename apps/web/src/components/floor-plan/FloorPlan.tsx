import type { ReactNode } from 'react';

import type { PublicFloor, PublicRoomCard } from '@/lib/api/public-types';

import { FloorSection } from './FloorSection';
import { PublicRoomLink } from './PublicRoomLink';

export interface FloorPlanProps<Floor extends PublicFloor> {
  /** In display order: the API sends the top floor first. */
  floors: readonly Floor[];
  /** Defaults to a link to the room page; /admin/rooms passes a button that opens its menu. */
  renderRoom?: (room: Floor['rooms'][number]) => ReactNode;
  /** Beside the heading of a floor, on /admin/rooms. */
  renderFloorActions?: (floor: Floor) => ReactNode;
  /** e.g. "ยังไม่มีห้องว่างในชั้นนี้" or "ไม่มีห้องที่ตรงกับตัวกรองในชั้นนี้" */
  emptyFloorText: string;
  /** Columns of the grid; the default fits a page without a sidebar. */
  columnsClassName?: string;
}

const publicRoomLink = (room: PublicRoomCard) => <PublicRoomLink room={room} />;

/** The id of an admin floor or room, which stays the same when its number is changed. */
const keyOf = (item: { number: number | string; id?: string }) => item.id ?? item.number;

/**
 * Rooms by floor, like the building: one section per floor with a grid that wraps on its own
 * (3 columns on a phone, 5 on a tablet, 10 on a desktop), so any number of rooms fits (AC-30).
 * No hooks: it renders on the server and works without JavaScript.
 */
export function FloorPlan<Floor extends PublicFloor>({
  floors,
  renderRoom = publicRoomLink,
  renderFloorActions,
  emptyFloorText,
  columnsClassName = 'grid-cols-3 sm:grid-cols-5 lg:grid-cols-10',
}: FloorPlanProps<Floor>) {
  return (
    <div className="space-y-6">
      {floors.map((floor) => (
        <FloorSection
          key={keyOf(floor)}
          floor={floor}
          emptyText={emptyFloorText}
          actions={renderFloorActions?.(floor)}
        >
          <ul role="list" className={`grid gap-2 ${columnsClassName}`}>
            {floor.rooms.map((room) => (
              <li key={keyOf(room)} className="min-w-0">
                {renderRoom(room)}
              </li>
            ))}
          </ul>
        </FloorSection>
      ))}
    </div>
  );
}
