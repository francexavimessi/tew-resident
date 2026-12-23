import { z } from 'zod';

import { AMENITY_ICON_NAMES } from '../amenity-icons';
import { MAX_BAHT, MAX_SATANG } from '../money';
import { PHOTO_CATEGORIES } from '../photo-alt';
import { ROOM_NUMBER_PATTERN } from '../room-numbering';
import { ROOM_STATUSES } from '../room-status';

/**
 * Contract of the public API (plan A4): every `/api/public/*` response is serialized through these
 * schemas. They are the allowlist of what the public may see (R2, R10):
 *   - every object is `.strict()`, so a field that is not listed here fails serialization (500)
 *     instead of reaching the browser;
 *   - no schema has a field for a person: no booker, resident, user, contact or slip;
 *   - pictures are references to public media only (`/media/<fileId>` or the placeholder).
 * Response schemas have no transforms, so the API's serializer can encode with them. The web app
 * imports the types from here.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** `src` of a picture: `/media/<fileId>` or `/media/placeholder`. The web loader adds `/w480` etc. */
export const MEDIA_SRC_PATTERN = new RegExp(`^/media/(placeholder|${UUID})$`);
/** An Open Graph image: the `og.jpg` (1200×630) variant of a picture or of the placeholder. */
export const OG_IMAGE_PATTERN = new RegExp(`^/media/(placeholder|${UUID})/og\\.jpg$`);
export const PLACEHOLDER_SRC = '/media/placeholder';

/** Card amenities: the first few by catalog order; the detail page lists them all. */
export const MAX_CARD_AMENITIES = 4;

const satang = z.int().min(0).max(MAX_SATANG);
const count = z.int().min(0);
const text = z.string().min(1);

export const mediaRefSchema = z
  .object({
    src: z.string().regex(MEDIA_SRC_PATTERN),
    /** Thai alt text, never empty. */
    alt: text,
  })
  .strict();

export const ogImageSchema = z.string().regex(OG_IMAGE_PATTERN);

export const publicAmenitySchema = z
  .object({
    code: text,
    label: text,
    /** A lucide icon name from amenity-icons.ts; the API sends `Check` for an unknown one. */
    icon: z.enum(AMENITY_ICON_NAMES),
  })
  .strict();

export const publicRoomCardSchema = z
  .object({
    number: z.string().regex(ROOM_NUMBER_PATTERN),
    typeCode: text,
    typeName: text,
    sizeSqm: z.number().positive(),
    rentSatang: satang,
    status: z.enum(ROOM_STATUSES),
    /** Room cover → first room photo → type cover → first type photo → placeholder (A3). */
    cover: mediaRefSchema,
    /** Highlight tag labels in tag order, e.g. "ห้องมุม". */
    tags: z.array(text),
    /** Room type and room amenities together, in catalog order, at most MAX_CARD_AMENITIES. */
    amenities: z.array(publicAmenitySchema).max(MAX_CARD_AMENITIES),
    /** First month's rent + deposit + move-in fees (computeMoveInCost). */
    moveInTotalSatang: satang,
  })
  .strict();

const floorRefSchema = z.object({ number: z.int(), label: text }).strict();

const countsSchema = z.object({ availableCount: count, totalCount: count }).strict();

/**
 * One floor. The counts cover the rooms that pass the type and price filters, not the "available
 * only" filter (A5), so `rooms.length` can be smaller than `totalCount`.
 */
export const publicFloorSchema = z
  .object({
    number: z.int(),
    /** e.g. "ชั้น 3" */
    label: text,
    availableCount: count,
    totalCount: count,
    rooms: z.array(publicRoomCardSchema),
  })
  .strict();

/** GET /api/public/rooms */
export const publicRoomsSchema = z
  .object({
    /** Highest floor first; only the requested floor when `floor` is set. */
    floors: z.array(publicFloorSchema),
    /** Sum of the counts of `floors`. */
    summary: countsSchema,
    /** Every live floor, highest first, for the floor chips (ignores every filter). */
    floorOptions: z.array(floorRefSchema),
  })
  .strict();

export const galleryItemSchema = z
  .object({
    src: z.string().regex(MEDIA_SRC_PATTERN),
    alt: text,
    /** null for the placeholder. */
    category: z.enum(PHOTO_CATEGORIES).nullable(),
    caption: z.string().nullable(),
  })
  .strict();

const httpsUrl = z.url({ protocol: /^https$/ });

const ratesSchema = z
  .object({ waterSatangPerUnit: satang, electricSatangPerUnit: satang })
  .strict();

/** The most rooms GET /api/public/room-suggestions returns, and how many without `limit`. */
export const MAX_ROOM_SUGGESTIONS = 12;
export const DEFAULT_ROOM_SUGGESTIONS = 6;

/** GET /api/public/room-suggestions: available rooms, the same cards as in /rooms. */
export const publicRoomSuggestionsSchema = z.array(publicRoomCardSchema).max(MAX_ROOM_SUGGESTIONS);

/**
 * GET /api/public/rooms/:roomNumber. The room's note is not here: it is internal, for admins only
 * (spec §2). Text for the public goes in highlight tags or the room type's description.
 */
export const publicRoomDetailSchema = z
  .object({
    number: z.string().regex(ROOM_NUMBER_PATTERN),
    floor: floorRefSchema,
    typeCode: text,
    typeName: text,
    typeDescription: z.string().nullable(),
    sizeSqm: z.number().positive(),
    rentSatang: satang,
    depositSatang: satang,
    status: z.enum(ROOM_STATUSES),
    cover: mediaRefSchema,
    /** og:image of the room page: the cover's og.jpg. */
    ogImage: ogImageSchema,
    /** The cover first, then room photos, then room type photos, each by sort order (A3). */
    gallery: z.array(galleryItemSchema).min(1),
    tags: z.array(text),
    /** Every amenity of the room and its type, in catalog order. */
    amenities: z.array(publicAmenitySchema),
    moveInCost: z
      .object({
        items: z.array(z.object({ label: text, amountSatang: satang }).strict()).min(2),
        totalSatang: satang,
      })
      .strict(),
    rates: ratesSchema,
    floorPlan: mediaRefSchema.nullable(),
    /** Video or 360° tour: the room's link, else its type's. */
    tourUrl: httpsUrl.nullable(),
  })
  .strict();

/** GET /api/public/site: the dorm profile. The dorm's own phone and LINE are public on purpose. */
export const publicSiteSchema = z
  .object({
    name: z.string(),
    tagline: z.string().nullable(),
    description: z.string().nullable(),
    logo: mediaRefSchema.nullable(),
    heroImages: z.array(mediaRefSchema),
    address: z
      .object({
        line: z.string().nullable(),
        subdistrict: z.string().nullable(),
        district: z.string().nullable(),
        province: z.string().nullable(),
        postalCode: z.string().nullable(),
      })
      .strict(),
    mapUrl: httpsUrl.nullable(),
    geo: z.object({ lat: z.number(), lng: z.number() }).strict().nullable(),
    phone: z.string().nullable(),
    lineId: z.string().nullable(),
    nearbyPlaces: z.array(
      z
        .object({
          name: text,
          category: text,
          distanceM: z.int().min(0).nullable(),
          note: z.string().nullable(),
        })
        .strict(),
    ),
    rates: ratesSchema,
    /** Every live room. */
    rooms: countsSchema,
    /** Lowest and highest rent of the live rooms; null when there are none. */
    priceRange: z.object({ minRentSatang: satang, maxRentSatang: satang }).strict().nullable(),
    /** SITE_INDEXABLE: false until go-live (robots and noindex follow it). */
    indexable: z.boolean(),
    /** What the admin has switched on. */
    features: z
      .object({
        /** The booking form needs a deposit slip (AC-52). */
        requireDepositSlip: z.boolean(),
        /** Viewings can be booked at /visit (AC-54). */
        visitsEnabled: z.boolean(),
      })
      .strict(),
    /** og:image of the site: the first hero image's og.jpg, else the placeholder's. */
    ogImage: ogImageSchema,
  })
  .strict();

/** GET /api/public/room-types: live room types for the type filter, in their order. */
export const publicRoomTypesSchema = z.array(z.object({ code: text, name: text }).strict());

/** GET /api/public/sitemap */
export const publicSitemapSchema = z
  .object({
    rooms: z.array(
      z
        .object({ number: z.string().regex(ROOM_NUMBER_PATTERN), lastModified: z.iso.datetime() })
        .strict(),
    ),
    /** When the profile shown on `/` last changed. */
    siteLastModified: z.iso.datetime(),
  })
  .strict();

/** Every `{ data }` schema of /api/public/*, by endpoint name. */
export const PUBLIC_RESPONSE_SCHEMAS = {
  site: publicSiteSchema,
  roomTypes: publicRoomTypesSchema,
  rooms: publicRoomsSchema,
  room: publicRoomDetailSchema,
  roomSuggestions: publicRoomSuggestionsSchema,
  sitemap: publicSitemapSchema,
} as const;

/**
 * Keys that would suggest personal data (AC-4, R10). No key of a public response may match,
 * except the `<endpoint>:<path>` entries of PUBLIC_KEY_ALLOWLIST (`*` = any array item).
 */
export const PII_KEY_DENYLIST = /name|phone|email|contact|slip|user|tenant/i;

/** Public keys that match the denylist: the dorm's own name and phone, names of things, a switch. */
export const PUBLIC_KEY_ALLOWLIST: ReadonlySet<string> = new Set([
  'site:name',
  'site:phone',
  'site:nearbyPlaces.*.name',
  'site:features.requireDepositSlip',
  'roomTypes:*.name',
  'rooms:floors.*.rooms.*.typeName',
  'room:typeName',
  'roomSuggestions:*.typeName',
]);

/** A successful public response. */
export const dataEnvelope = <Schema extends z.ZodType>(schema: Schema) =>
  z.object({ data: schema }).strict();

const FILTER_MESSAGES = {
  floor: 'ชั้นต้องเป็นตัวเลข',
  type: 'ประเภทห้องไม่ถูกต้อง',
  price: `ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน ${MAX_BAHT.toLocaleString('en-US')} บาท`,
  available: 'ตัวกรองห้องว่างใช้ได้เฉพาะค่า 1',
  maxBelowMin: 'ราคาสูงสุดต้องไม่น้อยกว่าราคาต่ำสุด',
  limit: `จำนวนห้องต้องเป็นตัวเลข 1–${MAX_ROOM_SUGGESTIONS}`,
  exclude: 'เลขห้องไม่ถูกต้อง',
} as const;

/** Query parameters with an empty value count as unset. */
const withoutEmptyValues = (query: unknown): unknown =>
  typeof query === 'object' && query !== null
    ? Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ''))
    : query;

const bahtFilter = z
  .string({ error: FILTER_MESSAGES.price })
  .regex(/^[0-9]{1,8}$/, FILTER_MESSAGES.price)
  .transform(Number)
  // More would not fit the integer satang column the price is compared with.
  .refine((baht) => baht <= MAX_BAHT, FILTER_MESSAGES.price);

/** A room type code (`room_types_code_ck`). */
const typeFilter = z
  .string({ error: FILTER_MESSAGES.type })
  .max(64, FILTER_MESSAGES.type)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, FILTER_MESSAGES.type);

/**
 * Query of GET /api/public/rooms (the same names as the `/rooms` URL, A5). Prices are whole baht.
 * Empty values count as unset and unknown parameters (such as `view`) are ignored.
 */
export const publicRoomsQuerySchema = z.preprocess(
  withoutEmptyValues,
  z
    .object({
      floor: z
        .string({ error: FILTER_MESSAGES.floor })
        .regex(/^-?[0-9]{1,3}$/, FILTER_MESSAGES.floor)
        .transform(Number)
        .optional(),
      type: typeFilter.optional(),
      min: bahtFilter.optional(),
      max: bahtFilter.optional(),
      available: z
        .literal('1', { error: FILTER_MESSAGES.available })
        .transform(() => true as const)
        .optional(),
    })
    .refine(({ min, max }) => min === undefined || max === undefined || max >= min, {
      path: ['max'],
      message: FILTER_MESSAGES.maxBelowMin,
    }),
);

/**
 * Query of GET /api/public/room-suggestions. `exclude` is one room number (any letter case);
 * rooms of `type` come first, then the others. Unknown parameters are ignored.
 */
export const publicRoomSuggestionsQuerySchema = z.preprocess(
  withoutEmptyValues,
  z.object({
    limit: z
      .string({ error: FILTER_MESSAGES.limit })
      .regex(/^[0-9]{1,2}$/, FILTER_MESSAGES.limit)
      .transform(Number)
      .refine((limit) => limit >= 1 && limit <= MAX_ROOM_SUGGESTIONS, FILTER_MESSAGES.limit)
      .default(DEFAULT_ROOM_SUGGESTIONS),
    exclude: z
      .string({ error: FILTER_MESSAGES.exclude })
      .regex(ROOM_NUMBER_PATTERN, FILTER_MESSAGES.exclude)
      .optional(),
    type: typeFilter.optional(),
  }),
);

export type MediaRef = z.output<typeof mediaRefSchema>;
export type PublicAmenity = z.output<typeof publicAmenitySchema>;
export type PublicRoomCard = z.output<typeof publicRoomCardSchema>;
export type PublicFloor = z.output<typeof publicFloorSchema>;
export type PublicRooms = z.output<typeof publicRoomsSchema>;
export type GalleryItem = z.output<typeof galleryItemSchema>;
export type PublicRoomDetail = z.output<typeof publicRoomDetailSchema>;
export type PublicSite = z.output<typeof publicSiteSchema>;
export type PublicRoomType = z.output<typeof publicRoomTypesSchema>[number];
export type PublicSitemap = z.output<typeof publicSitemapSchema>;
export type PublicRoomSuggestions = z.output<typeof publicRoomSuggestionsSchema>;
export type PublicRoomSuggestionsQuery = z.output<typeof publicRoomSuggestionsQuerySchema>;
export type PublicRoomsQuery = z.output<typeof publicRoomsQuerySchema>;
