import type { PublicRoomDetail } from '@/lib/api/public-types';

const ID = (n: number) => `/media/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Room 301 as the API sends it for the example seed: 5 pictures, a floor plan and a tour. */
export function makeRoomDetail(overrides: Partial<PublicRoomDetail> = {}): PublicRoomDetail {
  return {
    number: '301',
    floor: { number: 3, label: 'ชั้น 3' },
    typeCode: 'air',
    typeName: 'แอร์',
    typeDescription: 'ห้องแอร์ เฟอร์นิเจอร์ครบ',
    sizeSqm: 24,
    rentSatang: 450_000,
    depositSatang: 900_000,
    status: 'AVAILABLE',
    cover: { src: ID(1), alt: 'ห้อง 301 แอร์ 24 ตร.ม.' },
    ogImage: `${ID(1)}/og.jpg`,
    gallery: [
      { src: ID(1), alt: 'ห้อง 301 แอร์ 24 ตร.ม.', category: 'ROOM', caption: 'มุมเตียง' },
      { src: ID(2), alt: 'ห้อง 301 แอร์ 24 ตร.ม. มุมโต๊ะ', category: 'ROOM', caption: null },
      { src: ID(3), alt: 'ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ', category: 'BATHROOM', caption: null },
      { src: ID(4), alt: 'ห้อง 301 แอร์ 24 ตร.ม. – วิว', category: 'VIEW', caption: 'วิวสวน' },
      { src: ID(5), alt: 'ห้องแอร์ – ส่วนกลาง', category: 'COMMON_AREA', caption: null },
    ],
    tags: ['ห้องมุม', 'วิวสวน', 'ปรับปรุงใหม่', 'เงียบ'],
    amenities: [
      { code: 'air', label: 'แอร์', icon: 'AirVent' },
      { code: 'wifi', label: 'Wi-Fi ฟรี', icon: 'Wifi' },
      { code: 'water-heater', label: 'เครื่องทำน้ำอุ่น', icon: 'ShowerHead' },
      { code: 'bed', label: 'เตียงพร้อมที่นอน', icon: 'BedDouble' },
      { code: 'fridge', label: 'ตู้เย็น', icon: 'Refrigerator' },
    ],
    moveInCost: {
      items: [
        { label: 'ค่าเช่าเดือนแรก', amountSatang: 450_000 },
        { label: 'เงินประกัน', amountSatang: 900_000 },
        { label: 'ค่าทำความสะอาดก่อนเข้าอยู่', amountSatang: 50_000 },
      ],
      totalSatang: 1_400_000,
    },
    rates: { waterSatangPerUnit: 1800, electricSatangPerUnit: 800 },
    floorPlan: { src: ID(9), alt: 'แผนผังห้องแบบแอร์' },
    tourUrl: 'https://example.com/tour/air',
    ...overrides,
  };
}
