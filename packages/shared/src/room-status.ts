/**
 * Room status as guests and admins see it (spec §2). RESERVED and OCCUPIED always come from
 * bookings and tenancies; an admin can only switch AVAILABLE ↔ MAINTENANCE.
 */
export const ROOM_STATUSES = ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE'] as const;

export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** The Thai word shown next to the status icon, everywhere a status appears. */
export const ROOM_STATUS_LABEL_TH: Readonly<Record<RoomStatus, string>> = {
  AVAILABLE: 'ว่าง',
  RESERVED: 'ติดจอง',
  OCCUPIED: 'ไม่ว่าง',
  MAINTENANCE: 'ปิดปรับปรุง',
};
