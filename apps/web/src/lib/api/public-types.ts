/**
 * Types of the public API for the web app. The contract itself is the zod schemas in
 * packages/shared/src/schemas/public.ts (plan A4/A5); this file only re-exports their types and
 * adds the room-generic floor that the shared room components use.
 */
import type {
  PublicFloor as PublicFloorResponse,
  PublicRoomCard,
} from '@tew-resident/shared/schemas/public';

export type { RoomStatus } from '@tew-resident/shared/room-status';
export type {
  GalleryItem,
  MediaRef,
  PublicAmenity,
  PublicRoomCard,
  PublicRoomDetail,
  PublicRooms,
  PublicRoomType,
  PublicSite,
} from '@tew-resident/shared/schemas/public';

/**
 * One floor as the API returns it, generic in its room card so /admin/rooms can reuse the floor
 * components with its richer cards. The counts cover the rooms that pass the type and price
 * filters, not the "available only" filter, so `rooms.length` can be smaller than `totalCount`.
 */
export type PublicFloor<Room extends PublicRoomCard = PublicRoomCard> = Omit<
  PublicFloorResponse,
  'rooms'
> & { rooms: Room[] };

/**
 * A room on /admin/rooms (T25/T27). It carries every public card field, so the admin API must
 * also send `amenities` and `moveInTotalSatang`.
 */
export interface AdminRoomCard extends PublicRoomCard {
  id: string;
  tenantName?: string;
  activeBookingId?: string;
  activeTenancyId?: string;
  unpaidBillCount: number;
}
