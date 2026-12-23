import { formatBaht, formatBahtRange } from '@tew-resident/shared/money';
import { roomPhotoAlt } from '@tew-resident/shared/photo-alt';
import { ROOM_STATUS_LABEL_TH } from '@tew-resident/shared/room-status';
import { PLACEHOLDER_SRC } from '@tew-resident/shared/schemas/public';
import type { Metadata } from 'next';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import type { PublicRoomDetail, PublicSite } from '@/lib/api/public-types';

/**
 * Title, description, canonical, Open Graph and Twitter card of each public page (AC-34, AC-43,
 * plan A5 "SEO"). Every page has its own title and description, built from the dorm profile
 * (AC-31) and the room: the dorm's name, where it is and a price. URLs are paths; the public
 * layout's `metadataBase` (PUBLIC_SITE_URL) makes them absolute. A canonical never has a query, so
 * every filtered /rooms URL points at /rooms.
 *
 * Text typed by an admin is collapsed to one line and cut to a sane length between words (React
 * escapes it in the attributes).
 */

/** Longest title, in letters (grapheme clusters). */
export const TITLE_MAX = 100;
/** Longest description, in letters. */
export const DESCRIPTION_MAX = 160;
/** The dorm's name inside a title or description. */
const NAME_MAX = 60;
/** District and province inside a title or description. */
const PLACE_MAX = 40;

const OG_SIZE = { width: 1200, height: 630 } as const;
const PLACEHOLDER_OG_IMAGE = `${PLACEHOLDER_SRC}/og.jpg`;
const ELLIPSIS = '…';

const words = new Intl.Segmenter('th', { granularity: 'word' });
const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });

function letters(text: string): string[] {
  return Array.from(graphemes.segment(text), ({ segment }) => segment);
}

/**
 * `text` on one line, at most `max` letters: cut at the last word boundary that fits (Thai has no
 * spaces, so ICU finds the words), or between letters for one very long word, then "…". A Thai
 * vowel or tone mark is never separated from its letter.
 */
export function clipText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const all = letters(clean);
  if (all.length <= max) return clean;

  const room = max - ELLIPSIS.length;
  let kept = '';
  let count = 0;
  for (const { segment } of words.segment(clean)) {
    const size = letters(segment).length;
    if (count + size > room) break;
    kept += segment;
    count += size;
  }
  if (count < room / 2) kept = all.slice(0, room).join('');
  return `${kept.trimEnd()}${ELLIPSIS}`;
}

/** One line of admin text, or null when it is empty. */
function line(text: string | null | undefined): string | null {
  const clean = text?.replace(/\s+/g, ' ').trim();
  return clean ? clean : null;
}

function joined(parts: (string | null | undefined)[], separator = ' '): string {
  return parts.filter((part): part is string => Boolean(part)).join(separator);
}

/** "จตุจักร กรุงเทพมหานคร"; "เมืองเชียงใหม่" when the district already names the province. */
function locality(address: PublicSite['address']): string | null {
  const district = line(address.district);
  const province = line(address.province);
  const place = joined([district, province && !district?.includes(province) ? province : null]);
  return place ? clipText(place, PLACE_MAX) : null;
}

function dormName(site: PublicSite): string {
  return clipText(site.name, NAME_MAX);
}

function rentRange(site: PublicSite): string | null {
  const range = site.priceRange;
  return range ? `${formatBahtRange(range.minRentSatang, range.maxRentSatang)}/เดือน` : null;
}

interface OgImage {
  url: string;
  alt: string;
}

/** The og.jpg of the first hero picture (or the placeholder's), from the API. */
function siteImage(site: PublicSite | null): OgImage {
  if (!site) return { url: PLACEHOLDER_OG_IMAGE, alt: 'หอพัก' };
  return { url: site.ogImage, alt: site.heroImages[0]?.alt ?? site.name };
}

interface PageSeo {
  /** Canonical path, also og:url. */
  path: string;
  title: string;
  description: string;
  image: OgImage;
  site: PublicSite | null;
}

function pageMetadata({ path, title, description, image, site }: PageSeo): Metadata {
  const fullTitle = clipText(title, TITLE_MAX);
  const fullDescription = clipText(description, DESCRIPTION_MAX);
  return {
    title: fullTitle,
    description: fullDescription,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      locale: 'th_TH',
      url: path,
      ...(site ? { siteName: dormName(site) } : {}),
      title: fullTitle,
      description: fullDescription,
      images: [{ url: image.url, ...OG_SIZE, alt: image.alt }],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: fullDescription,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}

/** `/`: "<ชื่อหอ> หอพักใกล้<อำเภอ จังหวัด> ค่าเช่าเริ่ม 3,000 บาท/เดือน". */
export function homeMetadata(site: PublicSite | null): Metadata {
  if (!site) {
    return pageMetadata({
      path: '/',
      title: 'หอพัก',
      description: 'หอพัก ห้องว่าง ค่าเช่า และช่องทางติดต่อ',
      image: siteImage(null),
      site,
    });
  }
  const name = dormName(site);
  const place = locality(site.address);
  const kind = place ? `หอพักใกล้${place}` : 'หอพัก';
  const from = site.priceRange
    ? `ค่าเช่าเริ่ม ${formatBaht(site.priceRange.minRentSatang)}/เดือน`
    : null;
  const range = rentRange(site);
  const { availableCount, totalCount } = site.rooms;

  return pageMetadata({
    path: '/',
    title: joined([name, kind, from]),
    description: joined(
      [
        joined([
          name,
          kind,
          range ? `ค่าเช่า ${range}` : null,
          totalCount > 0 ? `ว่าง ${availableCount} จาก ${totalCount} ห้อง` : null,
        ]),
        line(site.tagline),
        line(site.description),
      ],
      ' · ',
    ),
    image: siteImage(site),
    site,
  });
}

/** `/rooms` (any filters): "ห้องว่าง 12 ห้อง | <ชื่อหอ>", canonical /rooms. */
export function roomsMetadata(site: PublicSite | null): Metadata {
  const listing = 'ดูรูปห้อง ผังห้องรายชั้น และสถานะห้องล่าสุด';
  if (!site) {
    return pageMetadata({
      path: '/rooms',
      title: 'ห้องว่าง',
      description: `ห้องว่างแยกตามชั้น ${listing}`,
      image: siteImage(null),
      site,
    });
  }
  const name = dormName(site);
  const place = locality(site.address);
  const range = rentRange(site);
  const { availableCount, totalCount } = site.rooms;

  return pageMetadata({
    path: '/rooms',
    title: `ห้องว่าง ${availableCount} ห้อง | ${name}`,
    description: joined([
      `ห้องว่าง ${availableCount} จาก ${totalCount} ห้อง ที่${name}`,
      place ? `ใกล้${place}` : null,
      range ? `ค่าเช่า ${range}` : null,
      listing,
    ]),
    image: siteImage(site),
    site,
  });
}

/** `/rooms/[roomNumber]`: "ห้อง 301 แอร์ 24 ตร.ม. 4,500 บาท/เดือน | <ชื่อหอ>"; og:image = cover. */
export function roomMetadata(room: PublicRoomDetail, site: PublicSite | null): Metadata {
  const summary = roomPhotoAlt({
    roomNumber: room.number,
    typeName: room.typeName,
    sizeSqm: room.sizeSqm,
  });
  const rent = `${formatBaht(room.rentSatang)}/เดือน`;
  const place = site ? locality(site.address) : null;

  return pageMetadata({
    path: roomHref(room.number),
    title: joined([`${summary} ${rent}`, site ? dormName(site) : null], ' | '),
    description: joined(
      [
        joined([
          summary,
          room.floor.label,
          `ค่าเช่า ${rent}`,
          `เงินประกัน ${formatBaht(room.depositSatang)}`,
          `สถานะ ${ROOM_STATUS_LABEL_TH[room.status]}`,
        ]),
        site ? joined([dormName(site), place ? `ใกล้${place}` : null]) : null,
      ],
      ' · ',
    ),
    image: { url: room.ogImage, alt: room.cover.alt },
    site,
  });
}

/** `/privacy`. */
export function privacyMetadata(site: PublicSite | null): Metadata {
  const title = 'ประกาศความเป็นส่วนตัว';
  return pageMetadata({
    path: '/privacy',
    title: site ? `${title} | ${dormName(site)}` : title,
    description:
      `${title} (ฉบับร่าง) ของ${site ? dormName(site) : 'หอพัก'}: ข้อมูลที่เก็บ เหตุผลที่เก็บ ` +
      'ระยะเวลาเก็บ และช่องทางติดต่อเรื่องข้อมูลส่วนบุคคล',
    image: siteImage(site),
    site,
  });
}
