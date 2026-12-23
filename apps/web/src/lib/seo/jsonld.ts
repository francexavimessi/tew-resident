import { formatBahtDecimal, formatBahtSymbol } from '@tew-resident/shared/money';
import { roomPhotoAlt } from '@tew-resident/shared/photo-alt';
import type { LodgingBusiness, PostalAddress, Product, WithContext } from 'schema-dts';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import type { PublicRoomDetail, PublicSite } from '@/lib/api/public-types';

/**
 * schema.org JSON-LD of the public pages (AC-36, plan A5 "SEO"), typed with schema-dts:
 *   - `/` is the dorm, a LodgingBusiness with the `@id` `<site>/#lodging`;
 *   - a room page is a Product with `additionalType` Room and an Offer in THB per month, sold by
 *     that `@id`. Not HotelRoom/Room as the main type: `offers` is not a property of Accommodation,
 *     so the validator would report an error (plan G7).
 * Only data of the dorm and its rooms goes in, from the public API (whose schemas already keep
 * personal data out, AC-4); URLs are absolute on PUBLIC_SITE_URL.
 */

/** Width of the picture variant used for JSON-LD images (the og.jpg comes first). */
const IMAGE_VARIANT = 'w1600';
const LOGO_VARIANT = 'w480';

function absolute(path: string, site: URL): string {
  return new URL(path, site).toString();
}

function text(value: string | null | undefined): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

/** `@id` of the dorm; each room's offer names it as the seller. */
export function lodgingId(site: URL): string {
  return absolute('/#lodging', site);
}

function postalAddress(address: PublicSite['address']): PostalAddress {
  const street = [text(address.line), text(address.subdistrict)].filter(Boolean).join(' ');
  const locality = text(address.district);
  const region = text(address.province);
  const postalCode = text(address.postalCode);
  return {
    '@type': 'PostalAddress',
    ...(street ? { streetAddress: street } : {}),
    ...(locality ? { addressLocality: locality } : {}),
    ...(region ? { addressRegion: region } : {}),
    ...(postalCode ? { postalCode } : {}),
    addressCountry: 'TH',
  };
}

/** "฿3,000–฿6,500" from the rents of every live room, or "฿4,500" when they are all the same. */
function priceRange({ minRentSatang, maxRentSatang }: NonNullable<PublicSite['priceRange']>) {
  const min = formatBahtSymbol(minRentSatang);
  return minRentSatang === maxRentSatang ? min : `${min}–${formatBahtSymbol(maxRentSatang)}`;
}

/** `/`: the dorm. */
export function lodgingBusinessJsonLd(site: PublicSite, base: URL): WithContext<LodgingBusiness> {
  const description = text(site.description) ?? text(site.tagline);
  const telephone = text(site.phone);
  return {
    '@context': 'https://schema.org',
    '@type': 'LodgingBusiness',
    '@id': lodgingId(base),
    name: site.name,
    ...(description ? { description } : {}),
    url: absolute('/', base),
    ...(telephone ? { telephone } : {}),
    address: postalAddress(site.address),
    ...(site.geo
      ? { geo: { '@type': 'GeoCoordinates', latitude: site.geo.lat, longitude: site.geo.lng } }
      : {}),
    ...(site.mapUrl ? { hasMap: site.mapUrl } : {}),
    ...(site.priceRange ? { priceRange: priceRange(site.priceRange) } : {}),
    // The og.jpg is the first hero picture as a JPEG; the other heroes follow.
    image: [
      absolute(site.ogImage, base),
      ...site.heroImages.slice(1).map((hero) => absolute(`${hero.src}/${IMAGE_VARIANT}`, base)),
    ],
    ...(site.logo ? { logo: absolute(`${site.logo.src}/${LOGO_VARIANT}`, base) } : {}),
  };
}

/** `/rooms/[roomNumber]`: the room as a Product with its monthly rent as the Offer. */
export function roomProductJsonLd(room: PublicRoomDetail, base: URL): WithContext<Product> {
  const page = absolute(roomHref(room.number), base);
  const price = formatBahtDecimal(room.rentSatang);
  const summary = `${roomPhotoAlt({
    roomNumber: room.number,
    typeName: room.typeName,
    sizeSqm: room.sizeSqm,
  })} ${room.floor.label}`;
  const more = text(room.typeDescription);

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${page}#room`,
    additionalType: 'https://schema.org/Room',
    name: `ห้อง ${room.number} ${room.typeName}`,
    description: more ? `${summary} · ${more}` : summary,
    url: page,
    sku: room.number,
    category: room.typeName,
    // The cover's og.jpg (AC-43), then the rest of the gallery.
    image: [
      absolute(room.ogImage, base),
      ...room.gallery
        .filter((item) => item.src !== room.cover.src)
        .map((item) => absolute(`${item.src}/${IMAGE_VARIANT}`, base)),
    ],
    additionalProperty: [
      {
        '@type': 'PropertyValue',
        name: 'ขนาดห้อง',
        value: room.sizeSqm,
        unitCode: 'MTK',
        unitText: 'ตร.ม.',
      },
      { '@type': 'PropertyValue', name: 'ชั้น', value: room.floor.label },
    ],
    offers: {
      '@type': 'Offer',
      url: page,
      price,
      priceCurrency: 'THB',
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price,
        priceCurrency: 'THB',
        unitCode: 'MON',
        unitText: 'เดือน',
      },
      availability:
        room.status === 'AVAILABLE'
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
      seller: { '@id': lodgingId(base) },
    },
  };
}

/**
 * JSON for a `<script type="application/ld+json">`. `<`, `>` and `&` become \u escapes, so text
 * typed by an admin (`</script>`, `<!--`) can never end the script; JSON.parse reads them back.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
