/**
 * Default alt text for pictures whose admin left it empty (AC-40, AC-37: every picture has Thai
 * alt text). The API fills these in when it serves a photo with no `alt_text`, so the text follows
 * the room when its type or size changes.
 */

/** Same values as the `photo_category` enum in the database. */
export const PHOTO_CATEGORIES = ['ROOM', 'BATHROOM', 'VIEW', 'COMMON_AREA'] as const;

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number];

export const PHOTO_CATEGORY_LABEL_TH: Readonly<Record<PhotoCategory, string>> = {
  ROOM: 'ห้อง',
  BATHROOM: 'ห้องน้ำ',
  VIEW: 'วิว',
  COMMON_AREA: 'ส่วนกลาง',
};

const sqm = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

/** "24", "24.5": at most one decimal, as `rooms.size_sqm` stores it. */
export function formatSqm(sizeSqm: number): string {
  return sqm.format(sizeSqm);
}

/** "แอร์" from "แอร์" or "ห้องแอร์", so "ห้อง" is never written twice. */
function typeWord(typeName: string): string {
  return typeName.trim().replace(/^ห้อง\s*/, '');
}

function join(...parts: (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined && part !== '').join(' ');
}

function categorySuffix(category: PhotoCategory): string {
  return category === 'ROOM' ? '' : ` – ${PHOTO_CATEGORY_LABEL_TH[category]}`;
}

export interface RoomPhotoAltInput {
  roomNumber: string;
  typeName: string;
  sizeSqm: number;
  category?: PhotoCategory;
}

/** A photo of one room: "ห้อง 301 แอร์ 24 ตร.ม." or "ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ". */
export function roomPhotoAlt({
  roomNumber,
  typeName,
  sizeSqm,
  category = 'ROOM',
}: RoomPhotoAltInput): string {
  return (
    join(`ห้อง ${roomNumber}`, typeWord(typeName), `${formatSqm(sizeSqm)} ตร.ม.`) +
    categorySuffix(category)
  );
}

export interface RoomTypePhotoAltInput {
  typeName: string;
  /** The size of the room the photo is shown for; room types have no size of their own. */
  sizeSqm?: number;
  category?: PhotoCategory;
}

/** A photo shared by every room of a type: "ห้องแอร์ 24 ตร.ม. – ห้องน้ำ". */
export function roomTypePhotoAlt({
  typeName,
  sizeSqm,
  category = 'ROOM',
}: RoomTypePhotoAltInput): string {
  const size = sizeSqm === undefined ? undefined : `${formatSqm(sizeSqm)} ตร.ม.`;
  return join(`ห้อง${typeWord(typeName)}`, size) + categorySuffix(category);
}

/** The floor plan of a room type: "แปลนห้องแอร์". */
export function floorPlanAlt(typeName: string): string {
  return `แปลนห้อง${typeWord(typeName)}`;
}

/** The branded placeholder shows the dorm's name, so that is its alt text. */
export function placeholderAlt(dormName: string): string {
  return dormName.trim() || 'ยังไม่มีรูปห้อง';
}

/** The dorm's logo: "โลโก้หอพักเทวา". */
export function logoAlt(dormName: string): string {
  const name = dormName.trim();
  return name === '' ? 'โลโก้หอพัก' : `โลโก้${name}`;
}
