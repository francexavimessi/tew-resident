import { PII_KEY_DENYLIST } from '@tew-resident/shared/schemas/public';
import { describe, expect, it } from 'vitest';

import type { RoomStatus } from '@/lib/api/public-types';
import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeSite } from '@/test/site-fixtures';

import { lodgingBusinessJsonLd, roomProductJsonLd, serializeJsonLd } from './jsonld';

const BASE = new URL('https://dorm.example.com');
const IMG = (n: number) =>
  `https://dorm.example.com/media/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('lodgingBusinessJsonLd (/, AC-36)', () => {
  it('has every field the plan lists for LodgingBusiness', () => {
    expect(lodgingBusinessJsonLd(makeSite(), BASE)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'LodgingBusiness',
      '@id': 'https://dorm.example.com/#lodging',
      name: 'หอพักตัวอย่างฟ้าใส',
      description: 'หอพัก 5 ชั้น ใกล้รถไฟฟ้าและร้านสะดวกซื้อ',
      url: 'https://dorm.example.com/',
      telephone: '020000000',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '99/9 ซอยตัวอย่าง ลาดยาว',
        addressLocality: 'จตุจักร',
        addressRegion: 'กรุงเทพมหานคร',
        postalCode: '10900',
        addressCountry: 'TH',
      },
      geo: { '@type': 'GeoCoordinates', latitude: 13.816, longitude: 100.56 },
      hasMap: 'https://www.google.com/maps?q=13.816,100.56',
      priceRange: '฿3,000–฿6,500',
      image: ['https://dorm.example.com/media/hero-1/og.jpg'],
    });
  });

  it('lists the og.jpg of the first hero, then the other hero pictures, and the logo', () => {
    const site = makeSite({
      heroImages: [
        { src: '/media/hero-1', alt: 'ด้านหน้า' },
        { src: '/media/hero-2', alt: 'ล็อบบี้' },
      ],
      logo: { src: '/media/logo-1', alt: 'โลโก้' },
    });
    expect(lodgingBusinessJsonLd(site, BASE)).toMatchObject({
      image: [
        'https://dorm.example.com/media/hero-1/og.jpg',
        'https://dorm.example.com/media/hero-2/w1600',
      ],
      logo: 'https://dorm.example.com/media/logo-1/w480',
    });
  });

  it('shows one price when every room costs the same, and leaves out what is not set', () => {
    const site = makeSite({
      description: null,
      tagline: 'ห้องสะอาด',
      phone: null,
      geo: null,
      mapUrl: null,
      priceRange: { minRentSatang: 450_000, maxRentSatang: 450_000 },
      address: {
        line: null,
        subdistrict: null,
        district: null,
        province: 'เชียงใหม่',
        postalCode: null,
      },
    });
    const ld = lodgingBusinessJsonLd(site, BASE);
    expect(ld).toMatchObject({
      description: 'ห้องสะอาด',
      priceRange: '฿4,500',
      address: { '@type': 'PostalAddress', addressRegion: 'เชียงใหม่', addressCountry: 'TH' },
    });
    expect(ld).not.toHaveProperty('telephone');
    expect(ld).not.toHaveProperty('geo');
    expect(ld).not.toHaveProperty('hasMap');
    expect(ld).not.toHaveProperty('address.streetAddress');

    const empty = lodgingBusinessJsonLd(makeSite({ priceRange: null }), BASE);
    expect(empty).not.toHaveProperty('priceRange');
  });
});

describe('roomProductJsonLd (/rooms/[roomNumber], AC-36)', () => {
  it('is a Product of type Room with an Offer in THB per month, sold by the dorm', () => {
    expect(roomProductJsonLd(makeRoomDetail(), BASE)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      '@id': 'https://dorm.example.com/rooms/301#room',
      additionalType: 'https://schema.org/Room',
      name: 'ห้อง 301 แอร์',
      description: 'ห้อง 301 แอร์ 24 ตร.ม. ชั้น 3 · ห้องแอร์ เฟอร์นิเจอร์ครบ',
      url: 'https://dorm.example.com/rooms/301',
      sku: '301',
      category: 'แอร์',
      image: [
        `${IMG(1)}/og.jpg`,
        `${IMG(2)}/w1600`,
        `${IMG(3)}/w1600`,
        `${IMG(4)}/w1600`,
        `${IMG(5)}/w1600`,
      ],
      additionalProperty: [
        {
          '@type': 'PropertyValue',
          name: 'ขนาดห้อง',
          value: 24,
          unitCode: 'MTK',
          unitText: 'ตร.ม.',
        },
        { '@type': 'PropertyValue', name: 'ชั้น', value: 'ชั้น 3' },
      ],
      offers: {
        '@type': 'Offer',
        url: 'https://dorm.example.com/rooms/301',
        price: '4500.00',
        priceCurrency: 'THB',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: '4500.00',
          priceCurrency: 'THB',
          unitCode: 'MON',
          unitText: 'เดือน',
        },
        availability: 'https://schema.org/InStock',
        seller: { '@id': 'https://dorm.example.com/#lodging' },
      },
    });
  });

  it('writes 450000 satang as "4500.00" THB per MON', () => {
    const { offers } = roomProductJsonLd(makeRoomDetail({ rentSatang: 450_000 }), BASE);
    expect(offers).toMatchObject({
      price: '4500.00',
      priceCurrency: 'THB',
      priceSpecification: { price: '4500.00', priceCurrency: 'THB', unitCode: 'MON' },
    });
  });

  it.each<[RoomStatus, string]>([
    ['AVAILABLE', 'https://schema.org/InStock'],
    ['RESERVED', 'https://schema.org/OutOfStock'],
    ['OCCUPIED', 'https://schema.org/OutOfStock'],
    ['MAINTENANCE', 'https://schema.org/OutOfStock'],
  ])('a room that is %s is %s', (status, availability) => {
    expect(roomProductJsonLd(makeRoomDetail({ status }), BASE).offers).toMatchObject({
      availability,
    });
  });

  it('never has the internal note of a room (spec §2)', () => {
    const withNote = { ...makeRoomDetail(), note: 'หมายเหตุภายใน' };
    expect(serializeJsonLd(roomProductJsonLd(withNote, BASE))).not.toContain('หมายเหตุภายใน');
  });

  it('describes a room whose type has no description, and encodes the room number', () => {
    const ld = roomProductJsonLd(makeRoomDetail({ number: 'A-101', typeDescription: null }), BASE);
    expect(ld).toMatchObject({
      '@id': 'https://dorm.example.com/rooms/A-101#room',
      description: 'ห้อง A-101 แอร์ 24 ตร.ม. ชั้น 3',
      url: 'https://dorm.example.com/rooms/A-101',
    });
  });
});

describe('serializeJsonLd', () => {
  it('escapes "<" so text typed by an admin cannot close the <script> (R2)', () => {
    const attack = '</script><script>alert(1)</script> & <!-- "quotes" \\ 🙂';
    const ld = lodgingBusinessJsonLd(makeSite({ description: attack }), BASE);
    const json = serializeJsonLd(ld);
    expect(json).not.toMatch(/<|>/);
    expect(json).toContain('\\u003c/script\\u003e');
    expect((JSON.parse(json) as { description: string }).description).toBe(attack);
  });
});

/** Every key path of `value`, with `*` for array items (as in PUBLIC_KEY_ALLOWLIST). */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => keyPaths(item, `${prefix}*.`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => [
    `${prefix}${key}`,
    ...keyPaths(child, `${prefix}${key}.`),
  ]);
}

/** The keys of the JSON-LD that match the PII denylist: the dorm's own name and phone, and names of things. */
const JSONLD_KEY_ALLOWLIST = new Set([
  'lodging:name',
  'lodging:telephone',
  'room:name',
  'room:additionalProperty.*.name',
]);

describe('JSON-LD and personal data (AC-4, R10)', () => {
  it.each([
    ['lodging', lodgingBusinessJsonLd(makeSite({ logo: { src: '/media/l', alt: 'โลโก้' } }), BASE)],
    ['room', roomProductJsonLd(makeRoomDetail(), BASE)],
  ])('%s has no key from the PII denylist outside the allowlist', (kind, ld) => {
    const flagged = keyPaths(ld)
      .filter((path) => PII_KEY_DENYLIST.test(path.split('.').at(-1) ?? ''))
      .filter((path) => !JSONLD_KEY_ALLOWLIST.has(`${kind}:${path}`));
    expect(flagged).toEqual([]);
  });
});
