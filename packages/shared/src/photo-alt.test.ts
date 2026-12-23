import { describe, expect, it } from 'vitest';

import {
  floorPlanAlt,
  formatSqm,
  logoAlt,
  PHOTO_CATEGORY_LABEL_TH,
  placeholderAlt,
  roomPhotoAlt,
  roomTypePhotoAlt,
} from './photo-alt';

describe('roomPhotoAlt', () => {
  it('describes a room photo as "ห้อง 301 แอร์ 24 ตร.ม."', () => {
    expect(roomPhotoAlt({ roomNumber: '301', typeName: 'แอร์', sizeSqm: 24 })).toBe(
      'ห้อง 301 แอร์ 24 ตร.ม.',
    );
  });

  it('names the category of photos that are not of the room itself', () => {
    expect(
      roomPhotoAlt({ roomNumber: '301', typeName: 'แอร์', sizeSqm: 24, category: 'BATHROOM' }),
    ).toBe('ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ');
    expect(
      roomPhotoAlt({ roomNumber: 'A101', typeName: 'พัดลม', sizeSqm: 18.5, category: 'VIEW' }),
    ).toBe('ห้อง A101 พัดลม 18.5 ตร.ม. – วิว');
  });

  it('does not repeat "ห้อง" when the type name already starts with it', () => {
    expect(roomPhotoAlt({ roomNumber: '501', typeName: 'ห้องสตูดิโอ', sizeSqm: 32 })).toBe(
      'ห้อง 501 สตูดิโอ 32 ตร.ม.',
    );
  });
});

describe('roomTypePhotoAlt', () => {
  it('describes a room-type photo as "ห้องแอร์ 24 ตร.ม. – ห้องน้ำ"', () => {
    expect(roomTypePhotoAlt({ typeName: 'แอร์', sizeSqm: 24, category: 'BATHROOM' })).toBe(
      'ห้องแอร์ 24 ตร.ม. – ห้องน้ำ',
    );
  });

  it('leaves out the category for room photos and the size when unknown', () => {
    expect(roomTypePhotoAlt({ typeName: 'แอร์', sizeSqm: 24 })).toBe('ห้องแอร์ 24 ตร.ม.');
    expect(roomTypePhotoAlt({ typeName: 'ห้องสตูดิโอ', category: 'COMMON_AREA' })).toBe(
      'ห้องสตูดิโอ – ส่วนกลาง',
    );
  });
});

describe('other generated alt texts', () => {
  it('formats sizes with at most one decimal', () => {
    expect(formatSqm(24)).toBe('24');
    expect(formatSqm(24.5)).toBe('24.5');
    expect(formatSqm(1200)).toBe('1,200');
  });

  it('labels every photo category in Thai', () => {
    expect(PHOTO_CATEGORY_LABEL_TH).toEqual({
      ROOM: 'ห้อง',
      BATHROOM: 'ห้องน้ำ',
      VIEW: 'วิว',
      COMMON_AREA: 'ส่วนกลาง',
    });
  });

  it('describes a floor plan, the placeholder and the logo', () => {
    expect(floorPlanAlt('แอร์')).toBe('แปลนห้องแอร์');
    expect(placeholderAlt('หอพักเทวา')).toBe('หอพักเทวา');
    expect(placeholderAlt('  ')).toBe('ยังไม่มีรูปห้อง');
    expect(logoAlt('หอพักเทวา')).toBe('โลโก้หอพักเทวา');
    expect(logoAlt('')).toBe('โลโก้หอพัก');
  });
});
