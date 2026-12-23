import type { Dashboard, RoomCounts } from '@tew-resident/shared/schemas/dashboard';
import type { NotificationItem } from '@tew-resident/shared/schemas/notifications';
import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import type {
  AdminFloorPlan,
  AdminRoom,
  AdminRoomCard,
  RemovalReport,
} from '@tew-resident/shared/schemas/rooms';

import type { RoomCatalog } from '@/components/admin/room-catalog';

import { makeRoom } from './room-fixtures';

/** A stable uuid for a number, such as that of a room. */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export function makeAdminRoom(overrides: Partial<AdminRoomCard> = {}): AdminRoomCard {
  const card = makeRoom(overrides);
  return {
    ...card,
    id: uuid(Number(card.number)),
    tenantName: null,
    activeTenancyId: null,
    activeBookingId: null,
    activeBookingStatus: null,
    unpaidBillCount: 0,
    ...overrides,
  };
}

export type AdminFloor = AdminFloorPlan['floors'][number];

export function makeAdminFloor(number: number, rooms: AdminRoomCard[]): AdminFloor {
  return {
    id: uuid(number),
    number,
    label: `ชั้น ${number}`,
    availableCount: rooms.filter(({ status }) => status === 'AVAILABLE').length,
    totalCount: rooms.length,
    rooms,
  };
}

export function makePlan(floors: AdminFloor[]): AdminFloorPlan {
  return {
    floors,
    floorOptions: floors.map(({ number, label }) => ({ number, label })),
    summary: {
      availableCount: floors.reduce((sum, floor) => sum + floor.availableCount, 0),
      totalCount: floors.reduce((sum, floor) => sum + floor.totalCount, 0),
    },
  };
}

export const TYPE_AIR = uuid(9001);
export const TYPE_OLD = uuid(9002);

export const makeRoomType = (overrides: Partial<RoomType> = {}): RoomType => ({
  id: TYPE_AIR,
  code: 'air',
  name: 'แอร์',
  description: null,
  tourUrl: null,
  amenityIds: [],
  floorPlan: null,
  photos: [],
  archived: false,
  roomCount: 1,
  ...overrides,
});

/** Photo number `n` of room 301; the first is the cover. */
export const makePhoto = (n: number, overrides: Partial<AdminPhoto> = {}): AdminPhoto => ({
  id: uuid(7000 + n),
  src: `/media/${uuid(8000 + n)}`,
  altText: null,
  defaultAlt: 'ห้อง 301 แอร์ 24 ตร.ม.',
  caption: null,
  category: 'ROOM',
  isCover: n === 1,
  ...overrides,
});

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
/** A file that begins like a picture of a phone. */
export const makePicture = (name = 'room.jpg', bytes: readonly number[] = JPEG): File =>
  new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });

/** Types: แอร์ and the archived โบราณ. Tags: ห้องมุม and the archived วิวสวน. Amenity: ตู้เย็น. */
export const makeCatalog = (overrides: Partial<RoomCatalog> = {}): RoomCatalog => ({
  roomTypes: [
    makeRoomType(),
    makeRoomType({ id: TYPE_OLD, code: 'old', name: 'โบราณ', archived: true }),
  ],
  tags: [
    { id: uuid(9101), label: 'ห้องมุม', archived: false, roomCount: 1 },
    { id: uuid(9102), label: 'วิวสวน', archived: true, roomCount: 1 },
  ],
  amenities: [{ id: uuid(9201), code: 'fridge', label: 'ตู้เย็น', icon: 'Refrigerator' }],
  ...overrides,
});

/** GET /api/admin/rooms/:id of room 301. */
export const makeRoomRecord = (overrides: Partial<AdminRoom> = {}): AdminRoom => ({
  id: uuid(301),
  number: '301',
  floor: { id: uuid(3), number: 3, label: 'ชั้น 3' },
  roomType: { id: TYPE_AIR, name: 'แอร์', archived: false },
  sizeSqm: 24,
  rentSatang: 450_000,
  depositSatang: 900_000,
  tourUrl: null,
  note: null,
  status: 'AVAILABLE',
  archivedAt: null,
  tagIds: [],
  amenityIds: [],
  photos: [],
  ...overrides,
});

type RoomResult = RemovalReport['rooms'][number];
export function makeReport(
  rooms: (Pick<RoomResult, 'number' | 'result'> & Partial<RoomResult>)[],
  floors: RemovalReport['floors'] = [],
): RemovalReport {
  return {
    dryRun: true,
    canRemove: rooms.every(({ result }) => result !== 'BLOCKED'),
    floors,
    rooms: rooms.map((room) => ({
      id: uuid(Number(room.number)),
      floorId: uuid(3),
      blocker: null,
      ...room,
    })),
  };
}

export const makeNotification = (overrides: Partial<NotificationItem> = {}): NotificationItem => ({
  id: uuid(1),
  type: 'BOOKING_CREATED',
  title: 'มีการจองใหม่ ห้อง 301',
  linkPath: '/admin/rooms',
  createdAt: '2026-12-20T03:00:00.000Z',
  readAt: null,
  ...overrides,
});

export const makeCounts = (
  byStatus: Partial<RoomCounts['byStatus']>,
  total: number,
): RoomCounts => ({
  total,
  byStatus: { AVAILABLE: 0, RESERVED: 0, OCCUPIED: 0, MAINTENANCE: 0, ...byStatus },
});

export const makeDashboard = (overrides: Partial<Dashboard> = {}): Dashboard => ({
  rooms: makeCounts({ AVAILABLE: 4, RESERVED: 1, OCCUPIED: 3, MAINTENANCE: 2 }, 10),
  occupancyPercent: 30.5,
  pendingBookings: 7,
  floors: [
    { id: uuid(3), number: 3, label: 'ชั้น 3', rooms: makeCounts({ AVAILABLE: 4 }, 4) },
    { id: uuid(2), number: 2, label: 'ชั้น 2', rooms: makeCounts({ OCCUPIED: 3 }, 6) },
  ],
  ...overrides,
});
