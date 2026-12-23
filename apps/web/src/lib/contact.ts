import type { PublicSite } from '@/lib/api/public-types';

/** `url` if it is an https link, else null (links typed by an admin open nothing else). */
export function httpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Link that opens a chat with the dorm in LINE, from the LINE ID in the settings: an official
 * account (`@name`) or a personal ID. An https link saved in place of the ID is used as it is.
 */
export function lineUrl(lineId: string | null | undefined): string | null {
  const id = lineId?.trim();
  if (!id) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(id)) return httpsUrl(id);
  return id.startsWith('@')
    ? `https://line.me/R/ti/p/${encodeURIComponent(id)}`
    : `https://line.me/ti/p/~${encodeURIComponent(id)}`;
}

/** `tel:` link of a phone number as typed ("02-000 0000" → "tel:020000000"). */
export function telHref(phone: string | null | undefined): string | null {
  const digits = phone?.replace(/[^\d+]/g, '') ?? '';
  return /\d/.test(digits) ? `tel:${digits}` : null;
}

/** How to reach the dorm, for ContactButtons in Client Components. */
export interface DormContact {
  phone: string | null;
  lineUrl: string | null;
  lineId: string | null;
}

export const dormContact = (site: PublicSite | null): DormContact => ({
  phone: site?.phone ?? null,
  lineUrl: lineUrl(site?.lineId),
  lineId: site?.lineId ?? null,
});

const km = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

/** Walking distance as people say it: "350 ม.", "1.2 กม.". */
export function formatDistance(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} ม.` : `${km.format(metres / 1000)} กม.`;
}

/** The dorm's address on one line, or null when none is set. */
export function formatAddress(address: PublicSite['address']): string | null {
  const parts = [
    address.line,
    address.subdistrict,
    address.district,
    address.province,
    address.postalCode,
  ].filter((part): part is string => Boolean(part?.trim()));
  return parts.length > 0 ? parts.join(' ') : null;
}
