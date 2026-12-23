import { readFile } from 'node:fs/promises';

import { isAmenityIconName } from '@tew-resident/shared/amenity-icons';
import { MAX_BAHT, MoneyParseError, parseBahtToSatang } from '@tew-resident/shared/money';
import { PHOTO_CATEGORIES } from '@tew-resident/shared/photo-alt';
import {
  findDuplicateRoomNumbers,
  RoomNumberingError,
  roomNumbersFor,
} from '@tew-resident/shared/room-numbering';
import {
  VISIT_CAPACITY,
  VISIT_HORIZON_DAYS,
  VISIT_SLOT_MINUTES,
  type VisitScheduleChanges,
  visitScheduleChangesSchema,
} from '@tew-resident/shared/schemas/visits';
import { rangeShorterThanSlot } from '@tew-resident/shared/visit-slots';
import { z } from 'zod';

/**
 * The seed config (plan T4, AC-31): one JSON file describes a whole dorm, so installing the system
 * for another dorm needs a new file and no code. `apps/api/seed/dorm.example.json` (5 floors × 10
 * rooms) and `dorm.alt.json` (3 floors of 7/12/5 rooms, A101 numbering) are the two shipped ones.
 *
 * Money in the file is in baht (whole baht for rent, deposit and fees, as the database requires;
 * up to 2 decimals for utility rates) and becomes integer satang here. Photos are not files: each
 * entry asks the seed to draw a sample picture of that category (seed/placeholder-images.ts).
 */

const text = z.string().trim().min(1, 'ต้องไม่ว่าง');
const optionalText = z.string().trim().min(1).optional();
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'ใช้ได้เฉพาะ a-z, 0-9 และ - (เช่น air-24)');
const httpsUrl = z.url({ protocol: /^https$/, error: 'ต้องเป็นลิงก์ https://' });
/**
 * Whole baht. Written as a refinement rather than z.int() so a bad amount is reported together with
 * every other problem of the file (a failed type check would stop the cross-reference checks).
 */
const baht = (min: number, message: string) =>
  z.number().min(min, message).max(MAX_BAHT).refine(Number.isInteger, 'ต้องเป็นจำนวนบาทเต็ม');
const wholeBaht = baht(0, 'ต้องไม่ติดลบ');
const rentBaht = baht(1, 'ค่าเช่าต้องมากกว่า 0');
const sizeSqm = z
  .number()
  .positive()
  .max(9999.9)
  .refine((value) => Number.isInteger(value * 10), 'ขนาดมีทศนิยมได้ 1 ตำแหน่ง');

/** Baht with at most two decimals, turned into satang without floating-point maths. */
const bahtRate = z.number().transform((value, context) => {
  try {
    return parseBahtToSatang(String(value));
  } catch (error) {
    if (!(error instanceof MoneyParseError)) throw error;
    context.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

const photoSchema = z
  .object({
    category: z.enum(PHOTO_CATEGORIES).default('ROOM'),
    /** At most one cover per room and per room type. */
    cover: z.boolean().default(false),
    /** Thai alt text. Empty means the API generates one ("ห้อง 301 แอร์ 24 ตร.ม."). */
    alt: optionalText,
    caption: optionalText,
  })
  .strict();

const roomTypeSchema = z
  .object({
    code: slug,
    name: text,
    description: optionalText,
    /** Defaults for the rooms of this type; ranges and rooms may override them. */
    sizeSqm,
    rentBaht,
    depositBaht: wholeBaht,
    /** Amenity codes shared by every room of the type. */
    amenities: z.array(slug).default([]),
    tourUrl: httpsUrl.optional(),
    /** Draw a sample floor plan for the type. */
    floorPlan: z.boolean().default(false),
    photos: z.array(photoSchema).default([]),
  })
  .strict();

const numberingSchema = z
  .object({
    /** `{floor}`, `{n}`, `{nn}`, `{nnn}`; see shared/room-numbering.ts. Default `{floor}{nn}`. */
    template: z.string().min(1).optional(),
    prefix: z.string().optional(),
    suffix: z.string().optional(),
  })
  .strict();

const rangeSchema = numberingSchema
  .extend({
    from: z.int().min(0),
    to: z.int().min(0),
    roomType: slug,
    sizeSqm: sizeSqm.optional(),
    rentBaht: rentBaht.optional(),
    depositBaht: wholeBaht.optional(),
  })
  .strict();

const floorSchema = z
  .object({
    number: z.int().min(-99).max(999),
    /** Shown to people. Defaults to "ชั้น <number>". */
    label: optionalText,
    ranges: z.array(rangeSchema).default([]),
  })
  .strict();

/** Extras for one room, keyed by its number. */
const roomExtrasSchema = z
  .object({
    tags: z.array(text).default([]),
    /** Added to the room type's amenities. */
    amenities: z.array(slug).default([]),
    photos: z.array(photoSchema).default([]),
    tourUrl: httpsUrl.optional(),
    /** Internal: only admins see it. */
    note: optionalText,
    sizeSqm: sizeSqm.optional(),
    rentBaht: rentBaht.optional(),
    depositBaht: wholeBaht.optional(),
  })
  .strict();

/** Viewings (AC-54). What is left out has the default of the database. */
const visitScheduleSchema = z
  .object({
    enabled: z.boolean().default(true),
    slotMinutes: z.int().min(VISIT_SLOT_MINUTES.min).max(VISIT_SLOT_MINUTES.max).default(30),
    capacityPerSlot: z.int().min(VISIT_CAPACITY.min).max(VISIT_CAPACITY.max).default(2),
    horizonDays: z.int().min(VISIT_HORIZON_DAYS.min).max(VISIT_HORIZON_DAYS.max).default(14),
    /** The same hours for some days of the week; 0 is Sunday. A day can have several ranges. */
    hours: z.array(
      z.object({ days: z.array(z.int().min(0).max(6)).min(1), from: text, to: text }).strict(),
    ),
    closures: z.array(z.object({ date: z.iso.date(), note: optionalText }).strict()).default([]),
  })
  .strict();

const baseConfigSchema = z
  .object({
    dorm: z
      .object({
        name: text,
        tagline: optionalText,
        description: optionalText,
        address: z
          .object({
            line: optionalText,
            subdistrict: optionalText,
            district: optionalText,
            province: optionalText,
            postalCode: z
              .string()
              .regex(/^[0-9]{5}$/)
              .optional(),
          })
          .strict()
          .default({}),
        mapUrl: httpsUrl.optional(),
        geo: z
          .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
          .strict()
          .optional(),
        /** The dorm's public phone: 0XXXXXXXX or 0XXXXXXXXX. */
        phone: z
          .string()
          .regex(/^0[0-9]{8,9}$/, 'เบอร์โทรต้องเป็นตัวเลข 9–10 หลักขึ้นต้นด้วย 0')
          .optional(),
        lineId: optionalText,
        email: z.email().optional(),
        /** Draw a sample logo. */
        logo: z.boolean().default(false),
        /** One sample hero picture per entry, with its (required) Thai alt text. */
        heroImages: z.array(z.object({ alt: text }).strict()).default([]),
      })
      .strict(),
    settings: z
      .object({
        holdHours: z.int().min(1).max(168).optional(),
        waterRateBaht: bahtRate.optional(),
        electricRateBaht: bahtRate.optional(),
        billIssueDay: z.int().min(1).max(28).optional(),
        billDueDay: z.int().min(1).max(28).optional(),
      })
      .strict()
      .default({}),
    visitSchedule: visitScheduleSchema.optional(),
    nearbyPlaces: z
      .array(
        z
          .object({
            name: text,
            /** Free text such as transit, food, education, hospital, shopping. */
            category: slug,
            distanceM: z.int().min(0).optional(),
            note: optionalText,
          })
          .strict(),
      )
      .default([]),
    moveInFees: z
      .array(
        z
          .object({
            label: text,
            amountBaht: wholeBaht,
            /** Room type codes the fee applies to; omitted means every type. */
            roomTypes: z.array(slug).min(1).optional(),
          })
          .strict(),
      )
      .default([]),
    amenities: z
      .array(
        z
          .object({
            code: slug,
            label: text,
            icon: z.string().refine(isAmenityIconName, 'ไอคอนต้องอยู่ในรายการ amenity-icons.ts'),
          })
          .strict(),
      )
      .default([]),
    /** Highlight tag labels, in display order. */
    tags: z.array(text).default([]),
    /** Default numbering of every range. */
    roomNumbering: numberingSchema.default({}),
    roomTypes: z.array(roomTypeSchema).min(1),
    floors: z.array(floorSchema).min(1),
    rooms: z.record(z.string(), roomExtrasSchema).default({}),
  })
  .strict();

/** The config as it is before the cross-reference checks. */
type RawConfig = z.output<typeof baseConfigSchema>;

export const seedConfigSchema = baseConfigSchema.superRefine(checkReferences);

export type SeedConfigInput = z.input<typeof seedConfigSchema>;
export type SeedConfig = z.output<typeof seedConfigSchema>;
export type SeedPhoto = z.output<typeof photoSchema>;

/** One room of the config with every default applied. Rooms are in config order per floor. */
export interface PlannedRoom {
  floorNumber: number;
  number: string;
  roomTypeCode: string;
  sizeSqm: number;
  rentSatang: number;
  depositSatang: number;
  /** Order within its floor. */
  sortOrder: number;
  tags: string[];
  amenities: string[];
  photos: SeedPhoto[];
  tourUrl: string | undefined;
  note: string | undefined;
}

/** Every room the floors make, or a RoomNumberingError tagged with where it came from. */
function expandRanges(config: RawConfig): {
  rooms: Omit<PlannedRoom, 'tags' | 'amenities' | 'photos' | 'tourUrl' | 'note'>[];
  errors: { path: (string | number)[]; message: string }[];
} {
  const types = new Map(config.roomTypes.map((type) => [type.code, type]));
  const rooms: ReturnType<typeof expandRanges>['rooms'] = [];
  const errors: ReturnType<typeof expandRanges>['errors'] = [];

  config.floors.forEach((floor, floorIndex) => {
    let sortOrder = 0;
    floor.ranges.forEach((range, rangeIndex) => {
      const type = types.get(range.roomType);
      if (!type) return; // reported by checkReferences
      let numbers: string[];
      try {
        numbers = roomNumbersFor({
          floor: floor.number,
          from: range.from,
          to: range.to,
          template: range.template ?? config.roomNumbering.template,
          prefix: range.prefix ?? config.roomNumbering.prefix,
          suffix: range.suffix ?? config.roomNumbering.suffix,
        });
      } catch (error) {
        if (!(error instanceof RoomNumberingError)) throw error;
        const field = error.field === 'floor' ? 'number' : error.field;
        const path =
          field === 'number'
            ? ['floors', floorIndex, 'number']
            : ['floors', floorIndex, 'ranges', rangeIndex, field];
        errors.push({ path, message: error.message });
        return;
      }
      for (const number of numbers) {
        rooms.push({
          floorNumber: floor.number,
          number,
          roomTypeCode: type.code,
          sizeSqm: range.sizeSqm ?? type.sizeSqm,
          rentSatang: (range.rentBaht ?? type.rentBaht) * 100,
          depositSatang: (range.depositBaht ?? type.depositBaht) * 100,
          sortOrder: sortOrder++,
        });
      }
    });
  });
  return { rooms, errors };
}

/** Values that appear more than once, compared exactly (codes, tags and floors, not rooms). */
function duplicatesOf(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

type VisitScheduleConfig = NonNullable<RawConfig['visitSchedule']>;

/** As the back office would send it. */
export const plannedVisitSchedule = ({ enabled, hours, closures, ...rest }: VisitScheduleConfig) =>
  ({
    ...rest,
    visitsEnabled: enabled,
    hours: hours.flatMap(({ days, from, to }) =>
      days.map((weekday) => ({ weekday, startTime: from, endTime: to })),
    ),
    closures: closures.map(({ date, note }) => ({ date, note: note ?? null })),
  }) satisfies VisitScheduleChanges;

function checkVisitSchedule(
  config: VisitScheduleConfig,
  issue: (path: string[], message: string) => void,
): void {
  const schedule = plannedVisitSchedule(config);
  const { error } = visitScheduleChangesSchema.safeParse(schedule);
  // One range of the file becomes several, so the place in the list would mislead.
  for (const { path, message } of error?.issues ?? []) {
    issue(['visitSchedule', String(path[0])], message);
  }
  if (error) return;
  const short = rangeShorterThanSlot(schedule);
  if (short) {
    const range = `${short.startTime}–${short.endTime}`;
    issue(['visitSchedule', 'hours'], `ช่วง ${range} สั้นกว่าความยาวรอบ`);
  }
}

function checkReferences(config: RawConfig, context: z.RefinementCtx): void {
  const issue = (path: (string | number)[], message: string) =>
    context.addIssue({ code: 'custom', path, message });

  const typeCodes = new Set(config.roomTypes.map((type) => type.code));
  const amenityCodes = new Set(config.amenities.map((amenity) => amenity.code));
  const tags = new Set(config.tags);

  for (const [list, values] of [
    ['roomTypes', config.roomTypes.map((type) => type.code)],
    ['amenities', config.amenities.map((amenity) => amenity.code)],
    ['tags', config.tags],
    ['floors', config.floors.map((floor) => String(floor.number))],
  ] as const) {
    const repeated = duplicatesOf(values);
    if (repeated.length > 0) issue([list], `มีค่าซ้ำ: ${repeated.join(', ')}`);
  }

  const checkAmenities = (codes: readonly string[], path: (string | number)[]) =>
    codes.forEach((code, index) => {
      if (!amenityCodes.has(code)) issue([...path, index], `ไม่มี amenity รหัส ${code}`);
    });
  const checkPhotos = (photos: readonly SeedPhoto[], path: (string | number)[]) => {
    if (photos.filter((photo) => photo.cover).length > 1) issue(path, 'ตั้งรูปปกได้รูปเดียว');
  };

  config.roomTypes.forEach((type, index) => {
    checkAmenities(type.amenities, ['roomTypes', index, 'amenities']);
    checkPhotos(type.photos, ['roomTypes', index, 'photos']);
  });
  config.moveInFees.forEach((fee, feeIndex) =>
    fee.roomTypes?.forEach((code, index) => {
      if (!typeCodes.has(code)) {
        issue(['moveInFees', feeIndex, 'roomTypes', index], `ไม่มีประเภทห้องรหัส ${code}`);
      }
    }),
  );
  config.floors.forEach((floor, floorIndex) =>
    floor.ranges.forEach((range, rangeIndex) => {
      if (!typeCodes.has(range.roomType)) {
        issue(
          ['floors', floorIndex, 'ranges', rangeIndex, 'roomType'],
          `ไม่มีประเภทห้องรหัส ${range.roomType}`,
        );
      }
    }),
  );

  if (config.visitSchedule) checkVisitSchedule(config.visitSchedule, issue);

  const { rooms, errors } = expandRanges(config);
  for (const { path, message } of errors) issue(path, message);
  const repeated = findDuplicateRoomNumbers(rooms.map((room) => room.number));
  if (repeated.length > 0) issue(['floors'], `เลขห้องซ้ำกัน: ${repeated.join(', ')}`);

  const numbers = new Set(rooms.map((room) => room.number));
  for (const [number, extras] of Object.entries(config.rooms)) {
    if (!numbers.has(number)) {
      issue(['rooms', number], `ไม่มีห้อง ${number} ในชั้นที่กำหนด`);
      continue;
    }
    extras.tags.forEach((tag, index) => {
      if (!tags.has(tag)) issue(['rooms', number, 'tags', index], `ไม่มีแท็ก "${tag}" ใน tags`);
    });
    checkAmenities(extras.amenities, ['rooms', number, 'amenities']);
    checkPhotos(extras.photos, ['rooms', number, 'photos']);
  }
}

/** Every room of a valid config, with its extras and every default applied. */
export function planRooms(config: SeedConfig): PlannedRoom[] {
  const { rooms } = expandRanges(config);
  return rooms.map((room) => {
    const extras = config.rooms[room.number];
    return {
      ...room,
      sizeSqm: extras?.sizeSqm ?? room.sizeSqm,
      rentSatang: extras?.rentBaht === undefined ? room.rentSatang : extras.rentBaht * 100,
      depositSatang:
        extras?.depositBaht === undefined ? room.depositSatang : extras.depositBaht * 100,
      tags: extras?.tags ?? [],
      amenities: extras?.amenities ?? [],
      photos: extras?.photos ?? [],
      tourUrl: extras?.tourUrl,
      note: extras?.note,
    };
  });
}

export interface SeedConfigIssue {
  /** Dot-separated path in the file, for example `floors.0.ranges.1.roomType`. */
  path: string;
  message: string;
}

/** The config file cannot be used. `message` lists every problem with its path. */
export class SeedConfigError extends Error {
  readonly issues: SeedConfigIssue[];

  constructor(issues: SeedConfigIssue[], source?: string) {
    const list = issues.map(({ path, message }) => `  ${path || '(root)'}: ${message}`).join('\n');
    super(`Invalid seed config${source ? ` ${source}` : ''}:\n${list}`);
    this.name = 'SeedConfigError';
    this.issues = issues;
  }
}

/** Validates parsed JSON. Throws SeedConfigError listing every problem. */
export function parseSeedConfig(input: unknown, source?: string): SeedConfig {
  const result = seedConfigSchema.safeParse(input);
  if (result.success) return result.data;
  throw new SeedConfigError(
    result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
    source,
  );
}

/** Reads and validates a seed config file. */
export async function readSeedConfig(file: string): Promise<SeedConfig> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      // The message quotes the file, which may be the wrong one (.env, a key), so keep only the
      // position. V8 ends some messages with it.
      const position = /at position (\d+)(?: \(line \d+ column \d+\))?$/.exec(error.message)?.[1];
      const where = position === undefined ? '' : ` (at position ${position})`;
      throw new SeedConfigError([{ path: '', message: `not valid JSON${where}` }], file);
    }
    throw error;
  }
  return parseSeedConfig(json, file);
}
