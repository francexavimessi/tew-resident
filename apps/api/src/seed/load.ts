import path from 'node:path';
import { parseArgs } from 'node:util';

import { emailSchema } from '@tew-resident/shared/email';
import { MIN_ADMIN_PASSWORD_LENGTH } from '@tew-resident/shared/schemas/auth';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { EnvError, parseEnv } from '../config/env';
import type { Database, Transaction } from '../db/client';
import {
  amenities,
  dormImages,
  floors,
  moveInFees,
  nearbyPlaces,
  photos,
  roomAmenities,
  roomTagAssignments,
  roomTags,
  roomTypeAmenities,
  roomTypes,
  rooms,
  settings,
  users,
  visitClosures,
  visitHours,
} from '../db/schema';
import { hashPassword } from '../modules/auth/password';
import type { FileRow, FilesService } from '../modules/files/service';
import type { FileKind } from '../storage/uploads';
import { planRooms, plannedVisitSchedule, type SeedConfig, type SeedPhoto } from './config-schema';
import { createDemoActivity, type DemoActivitySummary } from './demo-activity';
import { renderSamplePicture, type SampleScene } from './placeholder-images';

/**
 * `seed --config <file> [--if-empty] [--demo-activity]` (plan T4): loads a dorm from a seed config
 * into an empty database, in one transaction.
 *
 *   - The seed never overwrites: on a database that already has floors, rooms or room types it
 *     stops with an error, or with `--if-empty` does nothing (compose runs it on every start).
 *   - `--demo-activity` adds made-up bookings, residents and closed rooms (seed/demo-activity.ts).
 *   - An ADMIN account is created only when SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are both set
 *     (no defaults anywhere in code), and only if no account has that email yet. Production
 *     refuses both variables: a password does not belong in the server's environment.
 *   - Sample pictures are drawn and stored through the files service; if the transaction fails,
 *     every stored picture is removed again.
 * SEED_CONFIG and SEED_DEMO=true can stand in for `--config` and `--demo-activity`.
 */

export const SEED_USAGE =
  'Usage: seed --config <file.json> [--if-empty] [--demo-activity]\n' +
  '  SEED_CONFIG and SEED_DEMO=true may replace --config and --demo-activity.\n' +
  '  SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (both, at least 12 characters) create an admin;\n' +
  '  not in production.';

/** The seed cannot run as asked. The message never contains a password. */
export class SeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedError';
  }
}

export interface SeedAdmin {
  /** Normalized: trimmed and lowercase. */
  email: string;
  password: string;
}

export interface SeedCommand {
  /** Absolute path of the config file. */
  configPath: string;
  ifEmpty: boolean;
  demoActivity: boolean;
  admin?: SeedAdmin;
}

const seedEnvSchema = z.object({
  SEED_CONFIG: z.string().min(1).optional(),
  SEED_DEMO: z.stringbool().optional(),
  SEED_ADMIN_EMAIL: emailSchema.optional(),
  SEED_ADMIN_PASSWORD: z.string().min(MIN_ADMIN_PASSWORD_LENGTH).optional(),
});

const ARG_OPTIONS = {
  config: { type: 'string' },
  'if-empty': { type: 'boolean' },
  'demo-activity': { type: 'boolean' },
} as const;

/**
 * What is wrong with arguments parseArgs refused, naming only flags the seed knows. parseArgs' own
 * message repeats what was typed, and a password may be there, also as an unknown flag.
 */
function describeBadArguments(args: string[]): string {
  const { tokens } = parseArgs({ args, options: ARG_OPTIONS, strict: false, tokens: true });
  for (const token of tokens) {
    if (token.kind === 'positional') return 'Unexpected argument (not shown).';
    if (token.kind !== 'option') continue;
    const { name, value } = token;
    if (!Object.hasOwn(ARG_OPTIONS, name)) {
      return 'Unknown option (not shown).';
    }
    const takesValue = ARG_OPTIONS[name as keyof typeof ARG_OPTIONS].type === 'string';
    if (!takesValue && value !== undefined) return `Option --${name} takes no value.`;
    if (takesValue && (value === undefined || (!token.inlineValue && value.startsWith('-')))) {
      return `Option --${name} needs a value.`;
    }
  }
  return 'Bad arguments.';
}

const ADMIN_VARIABLES = ['SEED_ADMIN_EMAIL', 'SEED_ADMIN_PASSWORD'] as const;

/** Reads the command line and the SEED_* environment. Throws SeedError or EnvError. */
export function parseSeedCommand(
  argv: readonly string[],
  source: Record<string, string | undefined> = process.env,
): SeedCommand {
  // `pnpm db:seed -- --config …` passes the `--` through; it is not an end of options here.
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  let values;
  try {
    ({ values } = parseArgs({ args, options: ARG_OPTIONS, strict: true, allowPositionals: false }));
  } catch {
    throw new SeedError(`${describeBadArguments(args)}\n${SEED_USAGE}`);
  }

  if (source.NODE_ENV === 'production') {
    const set = ADMIN_VARIABLES.filter((variable) => source[variable]);
    if (set.length > 0) {
      const reason = 'must not be set in production; the seed creates no admin account there';
      throw new EnvError(set.map((variable) => ({ variable, reason })));
    }
  }

  const env = parseEnv(seedEnvSchema, source);
  const config = values.config ?? env.SEED_CONFIG;
  if (config === undefined || config === '') {
    throw new SeedError(`Missing --config <file> (or SEED_CONFIG).\n${SEED_USAGE}`);
  }

  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password } = env;
  if ((email === undefined) !== (password === undefined)) {
    const [missing, present] =
      email === undefined
        ? ['SEED_ADMIN_EMAIL', 'SEED_ADMIN_PASSWORD']
        : ['SEED_ADMIN_PASSWORD', 'SEED_ADMIN_EMAIL'];
    throw new EnvError([{ variable: missing, reason: `is required when ${present} is set` }]);
  }

  return {
    configPath: path.resolve(config),
    ifEmpty: values['if-empty'] ?? false,
    demoActivity: (values['demo-activity'] ?? false) || (env.SEED_DEMO ?? false),
    ...(email !== undefined && password !== undefined ? { admin: { email, password } } : {}),
  };
}

export interface SeedDeps {
  db: Database;
  files: FilesService;
}

export interface SeedOptions {
  /** On a database that already has a dorm: do nothing instead of failing. */
  ifEmpty?: boolean;
  demoActivity?: boolean;
  admin?: SeedAdmin;
  /** Draw and store sample pictures. Default true; tests that only need the structure skip them. */
  photos?: boolean;
}

export interface SeedSummary {
  /** False when the database already had a dorm and nothing of the config was written. */
  seeded: boolean;
  floors: number;
  rooms: number;
  roomTypes: number;
  /** Pictures stored: photos, floor plans, hero images and logo. */
  pictures: number;
  demo: DemoActivitySummary | null;
  admin: 'created' | 'exists' | 'skipped';
}

/** Session-independent lock so two seeds never interleave. */
const SEED_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('tew-resident:seed'))`;

async function hasDorm(tx: Transaction): Promise<boolean> {
  const result = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM ${floors})
        OR EXISTS (SELECT 1 FROM ${roomTypes})
        OR EXISTS (SELECT 1 FROM ${rooms}) AS found`);
  return result.rows[0]?.found === true;
}

/** Maps from config keys (codes, labels, numbers) to the ids that were inserted. */
function byKey<Row, Key>(rows: Row[], key: (row: Row) => Key): Map<Key, Row> {
  return new Map(rows.map((row) => [key(row), row]));
}

function lookup<Key, Value>(map: Map<Key, Value>, key: Key, what: string): Value {
  const value = map.get(key);
  if (value === undefined) throw new Error(`seed: unknown ${what} ${String(key)}`);
  return value;
}

type Uploader = (kind: FileKind, scene: SampleScene, variant: number) => Promise<FileRow>;

async function seedDorm(
  tx: Transaction,
  config: SeedConfig,
  options: SeedOptions,
  upload: Uploader,
): Promise<Omit<SeedSummary, 'admin'>> {
  const { dorm } = config;
  const drawPictures = options.photos !== false;
  let pictures = 0;
  const picture: Uploader = async (...args) => {
    pictures += 1;
    return upload(...args);
  };

  const [profile] = await tx
    .update(settings)
    .set({
      dormName: dorm.name,
      tagline: dorm.tagline ?? null,
      description: dorm.description ?? null,
      addressLine: dorm.address.line ?? null,
      subdistrict: dorm.address.subdistrict ?? null,
      district: dorm.address.district ?? null,
      province: dorm.address.province ?? null,
      postalCode: dorm.address.postalCode ?? null,
      mapUrl: dorm.mapUrl ?? null,
      geoLat: dorm.geo?.lat ?? null,
      geoLng: dorm.geo?.lng ?? null,
      contactPhone: dorm.phone ?? null,
      lineId: dorm.lineId ?? null,
      contactEmail: dorm.email ?? null,
      ...(config.settings.holdHours === undefined ? {} : { holdHours: config.settings.holdHours }),
      ...(config.settings.waterRateBaht === undefined
        ? {}
        : { waterRateSatang: config.settings.waterRateBaht }),
      ...(config.settings.electricRateBaht === undefined
        ? {}
        : { electricRateSatang: config.settings.electricRateBaht }),
      ...(config.settings.billIssueDay === undefined
        ? {}
        : { billIssueDay: config.settings.billIssueDay }),
      ...(config.settings.billDueDay === undefined
        ? {}
        : { billDueDay: config.settings.billDueDay }),
    })
    .where(eq(settings.id, 1))
    .returning({ holdHours: settings.holdHours });
  if (!profile) throw new Error('seed: the settings row (id = 1) is missing; run the migrations');

  if (config.visitSchedule) {
    const { hours, closures, ...rules } = plannedVisitSchedule(config.visitSchedule);
    await tx
      .update(settings)
      .set({
        visitsEnabled: rules.visitsEnabled,
        visitSlotMinutes: rules.slotMinutes,
        visitCapacityPerSlot: rules.capacityPerSlot,
        visitHorizonDays: rules.horizonDays,
      })
      .where(eq(settings.id, 1));
    // The file describes the whole schedule. There may be one already, set in the back office.
    await tx.delete(visitHours);
    await tx.delete(visitClosures);
    if (hours.length > 0) await tx.insert(visitHours).values(hours);
    if (closures.length > 0) await tx.insert(visitClosures).values(closures);
  }

  const amenityRows =
    config.amenities.length === 0
      ? []
      : await tx
          .insert(amenities)
          .values(
            config.amenities.map((amenity, index) => ({
              code: amenity.code,
              labelTh: amenity.label,
              icon: amenity.icon,
              sortOrder: index,
            })),
          )
          .returning({ id: amenities.id, code: amenities.code });
  const amenityIds = byKey(amenityRows, (row) => row.code);

  const tagRows =
    config.tags.length === 0
      ? []
      : await tx
          .insert(roomTags)
          .values(config.tags.map((label, index) => ({ labelTh: label, sortOrder: index })))
          .returning({ id: roomTags.id, label: roomTags.labelTh });
  const tagIds = byKey(tagRows, (row) => row.label);

  const typeRows = await tx
    .insert(roomTypes)
    .values(
      config.roomTypes.map((type, index) => ({
        code: type.code,
        nameTh: type.name,
        description: type.description ?? null,
        tourUrl: type.tourUrl ?? null,
        sortOrder: index,
      })),
    )
    .returning({ id: roomTypes.id, code: roomTypes.code });
  const typeIds = byKey(typeRows, (row) => row.code);

  const typeAmenities = config.roomTypes.flatMap((type) =>
    type.amenities.map((code) => ({
      roomTypeId: lookup(typeIds, type.code, 'room type').id,
      amenityId: lookup(amenityIds, code, 'amenity').id,
    })),
  );
  if (typeAmenities.length > 0) await tx.insert(roomTypeAmenities).values(typeAmenities);

  const fees = config.moveInFees.flatMap((fee, index) =>
    (fee.roomTypes ?? [null]).map((code) => ({
      labelTh: fee.label,
      amountSatang: fee.amountBaht * 100,
      roomTypeId: code === null ? null : lookup(typeIds, code, 'room type').id,
      sortOrder: index,
    })),
  );
  if (fees.length > 0) await tx.insert(moveInFees).values(fees);

  if (config.nearbyPlaces.length > 0) {
    await tx.insert(nearbyPlaces).values(
      config.nearbyPlaces.map((place, index) => ({
        nameTh: place.name,
        category: place.category,
        distanceM: place.distanceM ?? null,
        note: place.note ?? null,
        sortOrder: index,
      })),
    );
  }

  const floorRows = await tx
    .insert(floors)
    .values(
      config.floors.map((floor) => ({
        number: floor.number,
        label: floor.label ?? `ชั้น ${floor.number}`,
      })),
    )
    .returning({ id: floors.id, number: floors.number });
  const floorIds = byKey(floorRows, (row) => row.number);

  const planned = planRooms(config);
  const roomRows =
    planned.length === 0
      ? []
      : await tx
          .insert(rooms)
          .values(
            planned.map((room) => ({
              floorId: lookup(floorIds, room.floorNumber, 'floor').id,
              number: room.number,
              roomTypeId: lookup(typeIds, room.roomTypeCode, 'room type').id,
              sizeSqm: room.sizeSqm,
              monthlyRentSatang: room.rentSatang,
              depositSatang: room.depositSatang,
              tourUrl: room.tourUrl ?? null,
              note: room.note ?? null,
              sortOrder: room.sortOrder,
            })),
          )
          .returning({
            id: rooms.id,
            number: rooms.number,
            rentSatang: rooms.monthlyRentSatang,
            depositSatang: rooms.depositSatang,
          });
  const roomIds = byKey(roomRows, (row) => row.number);

  const extraAmenities = planned.flatMap((room) =>
    room.amenities.map((code) => ({
      roomId: lookup(roomIds, room.number, 'room').id,
      amenityId: lookup(amenityIds, code, 'amenity').id,
    })),
  );
  if (extraAmenities.length > 0) await tx.insert(roomAmenities).values(extraAmenities);

  const assignments = planned.flatMap((room) =>
    room.tags.map((label) => ({
      roomId: lookup(roomIds, room.number, 'room').id,
      tagId: lookup(tagIds, label, 'tag').id,
    })),
  );
  if (assignments.length > 0) await tx.insert(roomTagAssignments).values(assignments);

  if (drawPictures) {
    if (dorm.logo) {
      const logo = await picture('DORM_IMAGE', 'LOGO', 0);
      await tx.update(settings).set({ logoFileId: logo.id }).where(eq(settings.id, 1));
    }
    for (const [index, hero] of dorm.heroImages.entries()) {
      const file = await picture('DORM_IMAGE', 'BUILDING', index);
      await tx.insert(dormImages).values({ fileId: file.id, altText: hero.alt, sortOrder: index });
    }

    const addPhotos = async (
      list: readonly SeedPhoto[],
      target: { roomId: string } | { roomTypeId: string },
      variant: number,
    ) => {
      for (const [index, photo] of list.entries()) {
        const file = await picture('ROOM_PHOTO', photo.category, variant + index);
        await tx.insert(photos).values({
          ...target,
          fileId: file.id,
          category: photo.category,
          isCover: photo.cover,
          sortOrder: index,
          altText: photo.alt ?? null,
          caption: photo.caption ?? null,
        });
      }
    };

    for (const [index, type] of config.roomTypes.entries()) {
      const roomTypeId = lookup(typeIds, type.code, 'room type').id;
      await addPhotos(type.photos, { roomTypeId }, index);
      if (type.floorPlan) {
        const plan = await picture('ROOM_PHOTO', 'FLOOR_PLAN', index);
        await tx
          .update(roomTypes)
          .set({ floorPlanFileId: plan.id })
          .where(eq(roomTypes.id, roomTypeId));
      }
    }
    for (const [index, room] of planned.entries()) {
      await addPhotos(room.photos, { roomId: lookup(roomIds, room.number, 'room').id }, index + 1);
    }
  }

  const demo = options.demoActivity
    ? await createDemoActivity(tx, roomRows, { holdHours: profile.holdHours })
    : null;

  return {
    seeded: true,
    floors: floorRows.length,
    rooms: roomRows.length,
    roomTypes: typeRows.length,
    pictures,
    demo,
  };
}

/** Creates the admin unless an account with that email exists (which is left as it is). */
async function ensureAdmin(
  tx: Transaction,
  admin: SeedAdmin | undefined,
  passwordHash: string | null,
): Promise<SeedSummary['admin']> {
  if (admin === undefined || passwordHash === null) return 'skipped';
  const created = await tx
    .insert(users)
    .values({
      fullName: 'ผู้ดูแลระบบ',
      email: admin.email,
      passwordHash,
      role: 'ADMIN',
    })
    // Any conflict is the case-insensitive email index (users_email_uq): the account exists.
    .onConflictDoNothing()
    .returning({ id: users.id });
  return created.length === 1 ? 'created' : 'exists';
}

/**
 * Seeds `config` (see the module comment). Returns what was done. Throws SeedError when the
 * database already has a dorm and `ifEmpty` is not set; nothing is written then.
 */
export async function seedDatabase(
  { db, files }: SeedDeps,
  config: SeedConfig,
  options: SeedOptions = {},
): Promise<SeedSummary> {
  // Hashing is slow on purpose; do it before the transaction holds the lock.
  const passwordHash = options.admin ? await hashPassword(options.admin.password) : null;
  const stored: FileRow[] = [];

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(SEED_LOCK);
      const uploadInTx: Uploader = async (kind, scene, variant) => {
        const data = await renderSamplePicture(scene, variant);
        const row = await files.upload({ kind, data }, tx);
        stored.push(row);
        return row;
      };

      let summary: Omit<SeedSummary, 'admin'> = {
        seeded: false,
        floors: 0,
        rooms: 0,
        roomTypes: 0,
        pictures: 0,
        demo: null,
      };
      if (await hasDorm(tx)) {
        if (!options.ifEmpty) {
          throw new SeedError(
            'The database already has a dorm (floors, rooms or room types). The seed never ' +
              'overwrites data; use --if-empty to skip, or start from an empty database.',
          );
        }
      } else {
        summary = await seedDorm(tx, config, options, uploadInTx);
      }
      return { ...summary, admin: await ensureAdmin(tx, options.admin, passwordHash) };
    });
  } catch (error) {
    // The rows are gone with the transaction; remove the pictures they pointed at (R13).
    // One that cannot be removed must not hide why the seed failed or stop the others.
    await Promise.allSettled(stored.map(async (row) => files.deleteStored(row)));
    throw error;
  }
}
