import type { PublicSite } from '@/lib/api/public-types';

/** A dorm profile like the one the example seed makes. */
export function makeSite(overrides: Partial<PublicSite> = {}): PublicSite {
  return {
    name: 'หอพักตัวอย่างฟ้าใส',
    tagline: 'ห้องสะอาด สว่าง เดินทางสะดวก',
    description: 'หอพัก 5 ชั้น ใกล้รถไฟฟ้าและร้านสะดวกซื้อ',
    logo: null,
    heroImages: [{ src: '/media/hero-1', alt: 'อาคารหอพักด้านหน้า' }],
    address: {
      line: '99/9 ซอยตัวอย่าง',
      subdistrict: 'ลาดยาว',
      district: 'จตุจักร',
      province: 'กรุงเทพมหานคร',
      postalCode: '10900',
    },
    mapUrl: 'https://www.google.com/maps?q=13.816,100.56',
    geo: { lat: 13.816, lng: 100.56 },
    phone: '020000000',
    lineId: '@example-dorm',
    nearbyPlaces: [
      { name: 'ร้านสะดวกซื้อ', category: 'shopping', distanceM: 50, note: null },
      { name: 'สถานีรถไฟฟ้า', category: 'transit', distanceM: 350, note: 'เดิน 5 นาที' },
      { name: 'มหาวิทยาลัย', category: 'education', distanceM: 1200, note: null },
    ],
    rates: { waterSatangPerUnit: 1800, electricSatangPerUnit: 800 },
    rooms: { availableCount: 17, totalCount: 50 },
    priceRange: { minRentSatang: 300_000, maxRentSatang: 650_000 },
    indexable: false,
    features: { requireDepositSlip: false, visitsEnabled: false },
    ogImage: '/media/hero-1/og.jpg',
    ...overrides,
  };
}
