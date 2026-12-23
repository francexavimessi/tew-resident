import type { Metadata } from 'next';
import { describe, expect, it } from 'vitest';

import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeSite } from '@/test/site-fixtures';

import {
  clipText,
  DESCRIPTION_MAX,
  homeMetadata,
  privacyMetadata,
  roomMetadata,
  roomsMetadata,
  TITLE_MAX,
} from './metadata';

const site = makeSite();
const room301 = makeRoomDetail();
const room102 = makeRoomDetail({
  number: '102',
  floor: { number: 1, label: 'ชั้น 1' },
  typeCode: 'fan',
  typeName: 'พัดลม',
  sizeSqm: 20,
  rentSatang: 300_000,
  depositSatang: 600_000,
  status: 'OCCUPIED',
  ogImage: '/media/placeholder/og.jpg',
});

/** Every public page of P1 with its metadata. */
const pages: [string, Metadata][] = [
  ['/', homeMetadata(site)],
  ['/rooms', roomsMetadata(site)],
  ['/rooms/301', roomMetadata(room301, site)],
  ['/rooms/102', roomMetadata(room102, site)],
  ['/privacy', privacyMetadata(site)],
];

const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });
const length = (text: string) => [...graphemes.segment(text)].length;

function text(value: Metadata['title'] | Metadata['description']): string {
  if (typeof value !== 'string') throw new Error(`expected a plain string, got ${typeof value}`);
  return value;
}

describe('page titles and descriptions (AC-34)', () => {
  it('are different on every page', () => {
    const titles = pages.map(([, m]) => text(m.title));
    const descriptions = pages.map(([, m]) => text(m.description));
    expect(new Set(titles).size).toBe(pages.length);
    expect(new Set(descriptions).size).toBe(pages.length);
  });

  it('follow the plan’s patterns', () => {
    expect(homeMetadata(site).title).toBe(
      'หอพักตัวอย่างฟ้าใส หอพักใกล้จตุจักร กรุงเทพมหานคร ค่าเช่าเริ่ม 3,000 บาท/เดือน',
    );
    expect(roomsMetadata(site).title).toBe('ห้องว่าง 17 ห้อง | หอพักตัวอย่างฟ้าใส');
    expect(roomMetadata(room301, site).title).toBe(
      'ห้อง 301 แอร์ 24 ตร.ม. 4,500 บาท/เดือน | หอพักตัวอย่างฟ้าใส',
    );
    expect(privacyMetadata(site).title).toBe('ประกาศความเป็นส่วนตัว | หอพักตัวอย่างฟ้าใส');
  });

  it.each([
    ['/', homeMetadata(site), '3,000'],
    ['/rooms', roomsMetadata(site), '3,000–6,500 บาท'],
    ['/rooms/301', roomMetadata(room301, site), '4,500 บาท'],
    ['/rooms/102', roomMetadata(room102, site), '3,000 บาท'],
  ])('%s has the dorm name, where it is and a price in the title or description', (_, m, price) => {
    const both = `${text(m.title)} ${text(m.description)}`;
    expect(both).toContain('หอพักตัวอย่างฟ้าใส');
    expect(both).toContain('จตุจักร');
    expect(text(m.description)).toContain('จตุจักร');
    expect(text(m.description)).toContain(price);
  });

  it('describe the room: type, size, floor, rent, deposit and status, not its internal note', () => {
    expect(roomMetadata(room301, site).description).toBe(
      'ห้อง 301 แอร์ 24 ตร.ม. ชั้น 3 ค่าเช่า 4,500 บาท/เดือน เงินประกัน 9,000 บาท สถานะ ว่าง · ' +
        'หอพักตัวอย่างฟ้าใส ใกล้จตุจักร กรุงเทพมหานคร',
    );
    const withNote = { ...room301, note: 'หมายเหตุภายใน' };
    expect(roomMetadata(withNote, site).description).not.toContain('หมายเหตุภายใน');
    expect(roomMetadata(room102, site).description).toContain('สถานะ ไม่ว่าง');
  });

  it('give the counts and the rent range of the whole dorm on / and /rooms', () => {
    expect(homeMetadata(site).description).toContain('ว่าง 17 จาก 50 ห้อง');
    expect(roomsMetadata(site).description).toContain('ห้องว่าง 17 จาก 50 ห้อง');
  });

  it('leave out what the dorm has not set, without "null" or "undefined"', () => {
    const bare = makeSite({
      tagline: null,
      description: null,
      address: { line: null, subdistrict: null, district: null, province: null, postalCode: null },
      priceRange: null,
      rooms: { availableCount: 0, totalCount: 0 },
    });
    expect(homeMetadata(bare).title).toBe('หอพักตัวอย่างฟ้าใส หอพัก');
    for (const m of [homeMetadata(bare), roomsMetadata(bare), roomMetadata(room301, bare)]) {
      expect(`${text(m.title)} ${text(m.description)}`).not.toMatch(/null|undefined|ใกล้ /);
    }
  });

  it('still name the room when the dorm profile cannot be loaded', () => {
    expect(roomMetadata(room301, null).title).toBe('ห้อง 301 แอร์ 24 ตร.ม. 4,500 บาท/เดือน');
    expect(roomsMetadata(null).title).toBe('ห้องว่าง');
    expect(text(roomsMetadata(null).description)).not.toMatch(/null|undefined/);
  });

  it('are cut to a sane length from long admin text, on a word boundary', () => {
    const long = makeSite({
      name: `หอพัก${'สบายใจ'.repeat(300)}`,
      tagline: 'บรรทัดแรก\n\nบรรทัดที่สอง   มีช่องว่าง',
      description: 'ยาว'.repeat(1000),
    });
    for (const m of [
      homeMetadata(long),
      roomsMetadata(long),
      roomMetadata(room301, long),
      privacyMetadata(long),
    ]) {
      expect(length(text(m.title))).toBeLessThanOrEqual(TITLE_MAX);
      expect(length(text(m.description))).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(text(m.description)).not.toMatch(/\s{2}|\n/);
    }
    expect(roomMetadata(room301, long).title).toMatch(/^ห้อง 301 แอร์ 24 ตร\.ม\. 4,500 บาท/);
  });
});

describe('canonical, Open Graph and Twitter card (AC-34, AC-43)', () => {
  it.each(pages)('%s has its own path as canonical and og:url, without a query', (path, m) => {
    expect(m.alternates?.canonical).toBe(path);
    expect(m.openGraph).toMatchObject({ url: path });
  });

  it.each(pages)('%s has Thai Open Graph tags and a large Twitter card', (_, m) => {
    expect(m.openGraph).toMatchObject({
      type: 'website',
      locale: 'th_TH',
      siteName: 'หอพักตัวอย่างฟ้าใส',
      title: m.title,
      description: m.description,
    });
    expect(m.twitter).toMatchObject({
      card: 'summary_large_image',
      title: m.title,
      description: m.description,
    });
  });

  it('uses the og.jpg of the hero on the site pages', () => {
    for (const m of [homeMetadata(site), roomsMetadata(site), privacyMetadata(site)]) {
      expect(m.openGraph?.images).toEqual([
        { url: '/media/hero-1/og.jpg', width: 1200, height: 630, alt: 'อาคารหอพักด้านหน้า' },
      ]);
      expect(m.twitter?.images).toEqual([{ url: '/media/hero-1/og.jpg', alt: 'อาคารหอพักด้านหน้า' }]);
    }
  });

  it('uses the og.jpg of the room’s cover on a room page (AC-43)', () => {
    expect(roomMetadata(room301, site).openGraph?.images).toEqual([
      { url: `${room301.cover.src}/og.jpg`, width: 1200, height: 630, alt: room301.cover.alt },
    ]);
    expect(roomMetadata(room301, site).twitter?.images).toEqual([
      { url: `${room301.cover.src}/og.jpg`, alt: room301.cover.alt },
    ]);
  });

  it('uses the fallback picture for a room without one (AC-43) and when the profile is missing', () => {
    expect(roomMetadata(room102, site).openGraph?.images).toEqual([
      expect.objectContaining({ url: '/media/placeholder/og.jpg' }),
    ]);
    expect(roomsMetadata(null).openGraph?.images).toEqual([
      expect.objectContaining({ url: '/media/placeholder/og.jpg' }),
    ]);
  });
});

describe('clipText', () => {
  it('leaves short text alone but collapses white space', () => {
    expect(clipText('  ห้อง\n301   แอร์ ', 50)).toBe('ห้อง 301 แอร์');
  });

  it('cuts Thai text between words, never inside a letter with its marks', () => {
    const source = 'หอพักตัวอย่างฟ้าใสใกล้รถไฟฟ้าและร้านสะดวกซื้อเดินทางสะดวกปลอดภัย';
    for (let max = 6; max < length(source); max += 1) {
      const clipped = clipText(source, max);
      expect(length(clipped)).toBeLessThanOrEqual(max);
      expect(clipped.endsWith('…')).toBe(true);
      const kept = clipped.slice(0, -1);
      expect(source.startsWith(kept)).toBe(true);
      // The next character of the source starts a new letter: no orphaned vowel or tone mark.
      expect(source.slice(kept.length)).toMatch(/^[^ัิ-ฺ็-๎]/);
    }
  });

  it('cuts one very long word between letters', () => {
    // A run of Latin letters is a single word; Thai runs are split by ICU's dictionary.
    expect(clipText('a'.repeat(500), 10)).toBe(`${'a'.repeat(9)}…`);
    expect(length(clipText('ก'.repeat(500), 10))).toBeLessThanOrEqual(10);
  });
});
