import type { PublicFloor, PublicRoomCard, RoomStatus } from '@/lib/api/public-types';

/** A public room card with sensible defaults: room 301, air-con, 4,500 baht, available. */
export function makeRoom(overrides: Partial<PublicRoomCard> = {}): PublicRoomCard {
  const number = overrides.number ?? '301';
  return {
    number,
    typeCode: 'air',
    typeName: 'แอร์',
    sizeSqm: 24,
    rentSatang: 450_000,
    status: 'AVAILABLE',
    cover: { src: `/media/cover-${number}`, alt: `ห้อง ${number} แอร์ 24 ตร.ม.` },
    tags: [],
    amenities: [
      { code: 'air', label: 'แอร์', icon: 'AirVent' },
      { code: 'wifi', label: 'Wi-Fi ฟรี', icon: 'Wifi' },
    ],
    // rent 4,500 + deposit 9,000 + cleaning 500
    moveInTotalSatang: 1_400_000,
    ...overrides,
  };
}

/** Rooms 301, 302, … on floor 3, one per status given. */
export function makeRooms(floor: number, statuses: readonly RoomStatus[]): PublicRoomCard[] {
  return statuses.map((status, i) =>
    makeRoom({ number: `${floor}${String(i + 1).padStart(2, '0')}`, status }),
  );
}

/** A floor whose counts default to its rooms; pass counts to model filtered results. */
export function makeFloor(
  number: number,
  rooms: PublicRoomCard[],
  counts: Partial<Pick<PublicFloor, 'availableCount' | 'totalCount'>> = {},
): PublicFloor {
  return {
    number,
    label: `ชั้น ${number}`,
    availableCount: counts.availableCount ?? rooms.filter((r) => r.status === 'AVAILABLE').length,
    totalCount: counts.totalCount ?? rooms.length,
    rooms,
  };
}
