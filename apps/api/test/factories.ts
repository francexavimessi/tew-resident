import { createHash, randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import type { PgInsertValue } from 'drizzle-orm/pg-core';

import type { Queryable } from '../src/db/client';
import {
  amenities,
  bookings,
  files,
  floors,
  outboxEvents,
  photos,
  roomTags,
  roomTypes,
  rooms,
  tenancies,
  users,
  visits,
  visitSlots,
} from '../src/db/schema';

/**
 * Test data builders. Each inserts one valid row with defaults that satisfy every constraint and
 * returns it; pass overrides for what the test is about. Missing parents (floor, room type, room,
 * user, file) are created too. Contact details are fake and unique per call
 * (`booker<N>@example.test`, `08<N padded to 8 digits>`).
 */

let sequence = 0;
const nextNumber = () => (sequence += 1);

function single<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error('insert returned no row');
  return row;
}

export const fakePhone = (n: number) => `08${String(n % 100_000_000).padStart(8, '0')}`;

export type User = typeof users.$inferSelect;
export type Floor = typeof floors.$inferSelect;
export type RoomType = typeof roomTypes.$inferSelect;
export type Room = typeof rooms.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type Photo = typeof photos.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type Tenancy = typeof tenancies.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type VisitSlot = typeof visitSlots.$inferSelect;
export type Visit = typeof visits.$inferSelect;

export async function createUser(
  db: Queryable,
  overrides: Partial<typeof users.$inferInsert> = {},
): Promise<User> {
  const n = nextNumber();
  return single(
    await db
      .insert(users)
      .values({
        fullName: `ผู้ใช้ทดสอบ ${n}`,
        email: `user${n}@example.test`,
        role: 'RESIDENT',
        ...overrides,
      })
      .returning(),
  );
}

export function createAdmin(
  db: Queryable,
  overrides: Partial<typeof users.$inferInsert> = {},
): Promise<User> {
  return createUser(db, { role: 'ADMIN', ...overrides });
}

export async function createFloor(
  db: Queryable,
  overrides: Partial<typeof floors.$inferInsert> = {},
): Promise<Floor> {
  const number = nextNumber() % 30_000;
  return single(
    await db
      .insert(floors)
      .values({ number, label: `ชั้น ${number}`, ...overrides })
      .returning(),
  );
}

export async function createRoomType(
  db: Queryable,
  overrides: Partial<typeof roomTypes.$inferInsert> = {},
): Promise<RoomType> {
  const n = nextNumber();
  return single(
    await db
      .insert(roomTypes)
      .values({ code: `type-${n}`, nameTh: `ห้องแบบที่ ${n}`, ...overrides })
      .returning(),
  );
}

export async function createRoom(
  db: Queryable,
  overrides: Partial<typeof rooms.$inferInsert> = {},
): Promise<Room> {
  const n = nextNumber();
  const floorId = overrides.floorId ?? (await createFloor(db)).id;
  const roomTypeId = overrides.roomTypeId ?? (await createRoomType(db)).id;
  return single(
    await db
      .insert(rooms)
      .values({
        number: `R${n}`,
        sizeSqm: 24,
        monthlyRentSatang: 450_000,
        depositSatang: 900_000,
        ...overrides,
        floorId,
        roomTypeId,
      })
      .returning(),
  );
}

export async function createFile(
  db: Queryable,
  overrides: Partial<typeof files.$inferInsert> = {},
): Promise<FileRow> {
  const id = randomUUID();
  const kind = overrides.kind ?? 'ROOM_PHOTO';
  return single(
    await db
      .insert(files)
      .values({
        id,
        kind,
        storageKey: `${kind.toLowerCase()}/${id.slice(0, 2)}/${id}`,
        mime: 'image/webp',
        sizeBytes: 1024,
        sha256: createHash('sha256').update(id).digest('hex'),
        width: 1600,
        height: 1200,
        variants: ['w480.webp', 'w960.webp', 'w1600.webp'],
        ...overrides,
      })
      .returning(),
  );
}

/** A room photo by default. Pass `roomId: null` with `roomTypeId` for a room-type photo. */
export async function createPhoto(
  db: Queryable,
  overrides: Partial<typeof photos.$inferInsert> = {},
): Promise<Photo> {
  const target =
    'roomId' in overrides || 'roomTypeId' in overrides ? {} : { roomId: (await createRoom(db)).id };
  const fileId = overrides.fileId ?? (await createFile(db)).id;
  return single(
    await db
      .insert(photos)
      .values({ ...target, ...overrides, fileId })
      .returning(),
  );
}

/**
 * A verified WEB booking, PENDING with a hold 48 hours ahead (database clock). For an ADMIN
 * booking pass `source: 'ADMIN'` and `createdByAdminId`. Values may be SQL, for example
 * `holdExpiresAt: sql\`now() - interval '1 second'\``.
 */
export async function createBooking(
  db: Queryable,
  overrides: Partial<PgInsertValue<typeof bookings>> = {},
): Promise<Booking> {
  const n = nextNumber();
  const roomId = overrides.roomId ?? (await createRoom(db)).id;
  return single(
    await db
      .insert(bookings)
      .values({
        status: 'PENDING',
        source: 'WEB',
        moveInDate: '2027-01-15',
        contactName: `ผู้จองทดสอบ ${n}`,
        contactEmail: `booker${n}@example.test`,
        contactPhone: fakePhone(n),
        quotedRentSatang: 450_000,
        quotedDepositSatang: 900_000,
        holdExpiresAt: sql`now() + interval '48 hours'`,
        consentAt: sql`now()`,
        emailVerifiedAt: sql`now()`,
        ...overrides,
        roomId,
      })
      .returning(),
  );
}

/** An ACTIVE tenancy of a new RESIDENT in a new room, unless given. */
export async function createTenancy(
  db: Queryable,
  overrides: Partial<PgInsertValue<typeof tenancies>> = {},
): Promise<Tenancy> {
  const roomId = overrides.roomId ?? (await createRoom(db)).id;
  const userId = overrides.userId ?? (await createUser(db)).id;
  return single(
    await db
      .insert(tenancies)
      .values({
        status: 'ACTIVE',
        startDate: '2027-01-01',
        monthlyRentSatang: 450_000,
        depositSatang: 900_000,
        startWaterReading: 0,
        startElectricReading: 0,
        ...overrides,
        roomId,
        userId,
      })
      .returning(),
  );
}

/** A BOOKING_CREATED event about nothing in particular, not dispatched yet. */
export async function createOutboxEvent(
  db: Queryable,
  overrides: Partial<PgInsertValue<typeof outboxEvents>> = {},
): Promise<OutboxEvent> {
  return single(
    await db
      .insert(outboxEvents)
      .values({ type: 'BOOKING_CREATED', entity: 'booking', entityId: randomUUID(), ...overrides })
      .returning(),
  );
}

/** A 30-minute slot in the future; every call takes a later one, since `starts_at` is unique. */
export async function createVisitSlot(
  db: Queryable,
  overrides: Partial<PgInsertValue<typeof visitSlots>> = {},
): Promise<VisitSlot> {
  const startsAt = new Date(Date.UTC(2099, 0, 1) + nextNumber() * 30 * 60_000);
  const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
  return single(
    await db
      .insert(visitSlots)
      .values({ startsAt, endsAt, ...overrides })
      .returning(),
  );
}

/** A verified viewing, REQUESTED, in a new slot unless given. It has no rooms (`visit_rooms`). */
export async function createVisit(
  db: Queryable,
  overrides: Partial<PgInsertValue<typeof visits>> = {},
): Promise<Visit> {
  const n = nextNumber();
  const slotId = overrides.slotId ?? (await createVisitSlot(db)).id;
  return single(
    await db
      .insert(visits)
      .values({
        contactName: `ผู้นัดทดสอบ ${n}`,
        contactEmail: `visitor${n}@example.test`,
        contactPhone: fakePhone(n),
        consentAt: sql`now()`,
        emailVerifiedAt: sql`now()`,
        ...overrides,
        slotId,
      })
      .returning(),
  );
}

export async function createAmenity(
  db: Queryable,
  overrides: Partial<typeof amenities.$inferInsert> = {},
) {
  const n = nextNumber();
  return single(
    await db
      .insert(amenities)
      .values({
        code: `amenity-${n}`,
        labelTh: `สิ่งอำนวยความสะดวก ${n}`,
        icon: 'wifi',
        ...overrides,
      })
      .returning(),
  );
}

export async function createRoomTag(
  db: Queryable,
  overrides: Partial<typeof roomTags.$inferInsert> = {},
) {
  const n = nextNumber();
  return single(
    await db
      .insert(roomTags)
      .values({ labelTh: `แท็ก ${n}`, ...overrides })
      .returning(),
  );
}
