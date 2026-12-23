import type { AdminFloorPlan, AdminRoom, ArchivedItems } from '@tew-resident/shared/schemas/rooms';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { readSnapshot } from '../../db/snapshot';
import {
  ACTIVE_BOOKING_STATUSES,
  amenities,
  bookings,
  floors,
  roomAmenities,
  rooms,
  roomTagAssignments,
  roomTags,
  roomTypes,
  tenancies,
  users,
} from '../../db/schema';
import { roomStatusView } from '../../db/views';
import { orNotFound } from '../../http/errors';
import { statusNow } from '../bookings/status';
import { loadFloors } from '../public/read-model';
import { photosOf } from './photo-list';

/** Rooms as admins see them. The floor plan names tenants: never for anyone else (AC-4). */

/** One room, archived ones too. Throws NOT_FOUND. */
export const readRoom = (db: Database, id: string): Promise<AdminRoom> =>
  readSnapshot(db, async (tx) => {
    const [found] = await tx
      .select({
        id: rooms.id,
        number: rooms.number,
        floor: { id: floors.id, number: floors.number, label: floors.label },
        roomType: {
          id: roomTypes.id,
          name: roomTypes.nameTh,
          archived: sql<boolean>`${isNotNull(roomTypes.archivedAt)}`,
        },
        sizeSqm: rooms.sizeSqm,
        rentSatang: rooms.monthlyRentSatang,
        depositSatang: rooms.depositSatang,
        tourUrl: rooms.tourUrl,
        note: rooms.note,
        status: roomStatusView.status,
        archivedAt: rooms.archivedAt,
        tagIds: sql<string[]>`ARRAY(
          SELECT ${roomTags.id}::text FROM ${roomTagAssignments}
          JOIN ${roomTags} ON ${roomTags.id} = ${roomTagAssignments.tagId}
          WHERE ${roomTagAssignments.roomId} = ${rooms.id}
          ORDER BY ${roomTags.sortOrder}, ${roomTags.labelTh})`,
        amenityIds: sql<string[]>`ARRAY(
          SELECT ${amenities.id}::text FROM ${roomAmenities}
          JOIN ${amenities} ON ${amenities.id} = ${roomAmenities.amenityId}
          WHERE ${roomAmenities.roomId} = ${rooms.id}
          ORDER BY ${amenities.sortOrder}, ${amenities.code})`,
      })
      .from(rooms)
      .innerJoin(floors, eq(floors.id, rooms.floorId))
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .leftJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
      .where(eq(rooms.id, id));
    const { archivedAt, ...room } = orNotFound(found);
    return {
      ...room,
      archivedAt: archivedAt?.toISOString() ?? null,
      photos: await photosOf(tx, { roomId: id }),
    };
  });

/** Archived floors and rooms, the latest first. */
export const listArchived = (db: Database): Promise<ArchivedItems> =>
  readSnapshot(db, async (tx) => {
    const archivedFloors = await tx
      .select({
        id: floors.id,
        number: floors.number,
        label: floors.label,
        archivedAt: floors.archivedAt,
      })
      .from(floors)
      .where(isNotNull(floors.archivedAt))
      .orderBy(desc(floors.archivedAt), desc(floors.number));
    const archivedRooms = await tx
      .select({
        id: rooms.id,
        number: rooms.number,
        floor: {
          id: floors.id,
          number: floors.number,
          label: floors.label,
          archived: sql<boolean>`${isNotNull(floors.archivedAt)}`,
        },
        typeName: roomTypes.nameTh,
        archivedAt: rooms.archivedAt,
      })
      .from(rooms)
      .innerJoin(floors, eq(floors.id, rooms.floorId))
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .where(isNotNull(rooms.archivedAt))
      .orderBy(desc(rooms.archivedAt), asc(sql`length(${rooms.number})`), asc(rooms.number));
    const iso = <Item extends { archivedAt: Date | null }>(items: Item[]) =>
      items.flatMap(({ archivedAt, ...item }) =>
        archivedAt === null ? [] : [{ ...item, archivedAt: archivedAt.toISOString() }],
      );
    return { floors: iso(archivedFloors), rooms: iso(archivedRooms) };
  });

/**
 * The floor plan of the site, with who lives in each room and which booking holds it. All of it is
 * from one moment, and takes the same few queries for any number of rooms.
 */
export const readFloorPlan = (db: Database): Promise<AdminFloorPlan> =>
  readSnapshot(db, async (tx) => {
    const { floors: shown, floorOptions, summary } = await loadFloors(tx, {});
    const lived = await tx
      .select({ roomId: tenancies.roomId, id: tenancies.id, tenantName: users.fullName })
      .from(tenancies)
      .innerJoin(users, eq(users.id, tenancies.userId))
      .where(eq(tenancies.status, 'ACTIVE'));
    const held = await tx
      .select({ roomId: bookings.roomId, id: bookings.id, status: statusNow })
      .from(bookings)
      .innerJoin(rooms, eq(rooms.id, bookings.roomId))
      // Not one whose hold has ended, swept or not, like the status of the room.
      .where(and(inArray(statusNow, [...ACTIVE_BOOKING_STATUSES]), isNull(rooms.archivedAt)));
    const tenancyOf = new Map(lived.map((tenancy) => [tenancy.roomId, tenancy]));
    const bookingOf = new Map(held.map((booking) => [booking.roomId, booking]));
    return {
      summary,
      floorOptions,
      floors: shown.map((floor) => ({
        ...floor,
        rooms: floor.rooms.map(({ id, card }) => {
          const tenancy = tenancyOf.get(id);
          const booking = bookingOf.get(id);
          return {
            ...card,
            id,
            tenantName: tenancy?.tenantName ?? null,
            activeTenancyId: tenancy?.id ?? null,
            activeBookingId: booking?.id ?? null,
            activeBookingStatus:
              booking === undefined
                ? null
                : booking.status === 'APPROVED'
                  ? ('APPROVED' as const)
                  : ('PENDING' as const),
            unpaidBillCount: 0,
          };
        }),
      })),
    };
  });
