import { MAX_UPLOAD_BYTES, PICTURE_TYPES } from '@tew-resident/shared/upload-limits';

/** For `accept` of a file input. An iPhone that sees no HEIC here hands over a JPG by itself. */
export const PICTURE_ACCEPT = PICTURE_TYPES.join(',');

const MB = 1024 * 1024;
export const MAX_PICTURE_TEXT = `${MAX_UPLOAD_BYTES / MB} MB`;

const UNREADABLE = 'เปิดไฟล์นี้ไม่ได้ ถ้ารูปยังไม่ได้ดาวน์โหลดลงเครื่อง ให้ดาวน์โหลดก่อนแล้วเลือกใหม่';
const UNSUPPORTED = 'ใช้ได้เฉพาะรูป JPG, PNG หรือ WebP ให้เปิดรูปแล้วบันทึกเป็น JPG หรือถ่ายภาพหน้าจอของรูปแทน';
const HEIC =
  'เป็นรูปแบบ HEIC ของ iPhone ซึ่งเว็บเปิดไม่ได้ ให้ส่งรูปเข้าแอปแชตแล้วบันทึกกลับมา จะได้ไฟล์ JPG หรือตั้งกล้อง iPhone เป็นแบบ “เข้ากันได้มากที่สุด” แล้วถ่ายใหม่';

const HEIC_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];

type Kind = 'accepted' | 'heic' | 'other';

/** By the first 12 bytes, as the API does: the name and the type of a file are often wrong. */
function kindOf(head: Uint8Array): Kind {
  const text = String.fromCharCode(...head);
  if (text.startsWith('\xff\xd8\xff') || text.startsWith('\x89PNG\r\n\x1a\n')) return 'accepted';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'accepted';
  if (text.slice(4, 8) === 'ftyp' && HEIC_BRANDS.includes(text.slice(8, 12))) return 'heic';
  return 'other';
}

/** Why this file cannot be uploaded as a picture, and what to do about it; null when it can. */
export async function pictureProblem(file: File): Promise<string | null> {
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  } catch {
    return UNREADABLE;
  }
  if (head.length === 0) return UNREADABLE;
  const kind = kindOf(head);
  if (kind === 'heic') return HEIC;
  if (kind === 'other') return UNSUPPORTED;
  if (file.size > MAX_UPLOAD_BYTES) {
    // Rounded up, so that it never reads "5.0 MB, at most 5 MB".
    const size = (Math.ceil((file.size / MB) * 10) / 10).toFixed(1);
    return `ไฟล์ใหญ่ ${size} MB แต่ใช้ได้ไม่เกิน ${MAX_PICTURE_TEXT} กรุณาย่อรูปหรือบันทึกเป็นขนาดเล็กลงก่อน`;
  }
  return null;
}
