import type { RoomStatus } from '@tew-resident/shared/room-status';
import type { Dashboard, RoomCounts } from '@tew-resident/shared/schemas/dashboard';
import { count, desc, eq, isNull } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { readSnapshot } from '../../db/snapshot';
import { bookings, floors, rooms } from '../../db/schema';
import { roomStatusView } from '../../db/views';
import { statusNow } from '../bookings/status';

interface StatusCount {
  floorId: string;
  status: RoomStatus;
  rooms: number;
}

function sum(rows: readonly StatusCount[]): RoomCounts {
  const byStatus = { AVAILABLE: 0, RESERVED: 0, OCCUPIED: 0, MAINTENANCE: 0 };
  let total = 0;
  for (const row of rows) {
    byStatus[row.status] += row.rooms;
    total += row.rooms;
  }
  return { total, byStatus };
}

/** The numbers of the first page of the back office (AC-25), all from one moment. */
export const readDashboard = (db: Database): Promise<Dashboard> =>
  readSnapshot(db, async (tx) => {
    const floorList = await tx
      .select({ id: floors.id, number: floors.number, label: floors.label })
      .from(floors)
      .where(isNull(floors.archivedAt))
      .orderBy(desc(floors.number));
    // The view leaves archived rooms out; an archived floor has no other.
    const counted = await tx
      .select({ floorId: rooms.floorId, status: roomStatusView.status, rooms: count() })
      .from(rooms)
      .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
      .groupBy(rooms.floorId, roomStatusView.status);
    const pendingBookings = await tx.$count(bookings, eq(statusNow, 'PENDING'));

    const all = sum(counted);
    return {
      rooms: all,
      occupancyPercent:
        all.total === 0 ? 0 : Math.round((all.byStatus.OCCUPIED / all.total) * 1000) / 10,
      pendingBookings,
      floors: floorList.map((floor) => ({
        ...floor,
        rooms: sum(counted.filter(({ floorId }) => floorId === floor.id)),
      })),
    };
  });
