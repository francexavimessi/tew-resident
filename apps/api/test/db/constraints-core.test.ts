import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  bookings,
  dormImages,
  floors,
  moveInFees,
  nearbyPlaces,
  photos,
  roomAmenities,
  roomTagAssignments,
  roomTypeAmenities,
  roomTypes,
  rooms,
  settings,
  tenancies,
  users,
} from '../../src/db/schema';
import { catchPgError, PG_ERROR, useTestDb } from '../db';
import {
  createAdmin,
  createAmenity,
  createBooking,
  createFile,
  createFloor,
  createPhoto,
  createRoom,
  createRoomTag,
  createRoomType,
  createTenancy,
  createUser,
} from '../factories';

const t = useTestDb();

const { UNIQUE_VIOLATION, CHECK_VIOLATION, FOREIGN_KEY_VIOLATION } = PG_ERROR;

/** Expects `action` to fail on `constraint` with `code`. */
async function expectViolation(action: PromiseLike<unknown>, code: string, constraint: string) {
  const error = await catchPgError(action);
  expect({ code: error.code, constraint: error.constraint }).toEqual({ code, constraint });
}

describe('rooms', () => {
  it('rejects a second live room with the same number (AC-18, rooms_number_active_uq)', async () => {
    await createRoom(t.db, { number: '301' });
    await expectViolation(
      createRoom(t.db, { number: '301' }),
      UNIQUE_VIOLATION,
      'rooms_number_active_uq',
    );
  });

  it('compares room numbers without case (AC-18): A101 and a101 are the same room', async () => {
    await createRoom(t.db, { number: 'A101' });
    await expectViolation(
      createRoom(t.db, { number: 'a101' }),
      UNIQUE_VIOLATION,
      'rooms_number_active_uq',
    );
  });

  it('lets an archived room number be used again', async () => {
    const old = await createRoom(t.db, { number: '301' });
    await t.db
      .update(rooms)
      .set({ archivedAt: sql`now()` })
      .where(eq(rooms.id, old.id));
    await expect(createRoom(t.db, { number: '301' })).resolves.toMatchObject({ number: '301' });
  });

  it('rejects a room number outside [0-9A-Za-z-]{1,10} (rooms_number_ck)', async () => {
    await expectViolation(createRoom(t.db, { number: '30 1' }), CHECK_VIOLATION, 'rooms_number_ck');
    await expectViolation(createRoom(t.db, { number: '' }), CHECK_VIOLATION, 'rooms_number_ck');
  });

  it('rejects rent that is zero or negative (rooms_monthly_rent_satang_ck)', async () => {
    await expectViolation(
      createRoom(t.db, { monthlyRentSatang: 0 }),
      CHECK_VIOLATION,
      'rooms_monthly_rent_satang_ck',
    );
    await expectViolation(
      createRoom(t.db, { monthlyRentSatang: -450_000 }),
      CHECK_VIOLATION,
      'rooms_monthly_rent_satang_ck',
    );
  });

  it('rejects rent that is not whole baht, 450050 satang (AC-19, rooms_monthly_rent_whole_baht_ck)', async () => {
    await expectViolation(
      createRoom(t.db, { monthlyRentSatang: 450_050 }),
      CHECK_VIOLATION,
      'rooms_monthly_rent_whole_baht_ck',
    );
  });

  it('rejects a negative deposit (rooms_deposit_satang_ck)', async () => {
    await expectViolation(
      createRoom(t.db, { depositSatang: -100 }),
      CHECK_VIOLATION,
      'rooms_deposit_satang_ck',
    );
  });

  it('accepts a zero deposit but not one with satang (rooms_deposit_whole_baht_ck)', async () => {
    await expect(createRoom(t.db, { depositSatang: 0 })).resolves.toMatchObject({
      depositSatang: 0,
    });
    await expectViolation(
      createRoom(t.db, { depositSatang: 900_050 }),
      CHECK_VIOLATION,
      'rooms_deposit_whole_baht_ck',
    );
  });

  it('rejects a size of zero (rooms_size_sqm_ck)', async () => {
    await expectViolation(createRoom(t.db, { sizeSqm: 0 }), CHECK_VIOLATION, 'rooms_size_sqm_ck');
  });

  it('accepts only https tour links (rooms_tour_url_ck)', async () => {
    await expectViolation(
      createRoom(t.db, { tourUrl: 'http://example.test/tour' }),
      CHECK_VIOLATION,
      'rooms_tour_url_ck',
    );
    await expect(createRoom(t.db, { tourUrl: 'https://example.test/tour' })).resolves.toBeDefined();
  });
});

describe('deleting rooms, floors and room types (AC-39)', () => {
  it('refuses to delete a room that has a booking (bookings_room_id_rooms_id_fk)', async () => {
    const booking = await createBooking(t.db, { status: 'CANCELLED', cancelReason: 'ทดสอบ' });
    await expectViolation(
      t.db.delete(rooms).where(eq(rooms.id, booking.roomId)),
      FOREIGN_KEY_VIOLATION,
      'bookings_room_id_rooms_id_fk',
    );
  });

  it('refuses to delete a room that has a tenancy (tenancies_room_id_rooms_id_fk)', async () => {
    const tenancy = await createTenancy(t.db, { status: 'ENDED', endDate: '2027-06-30' });
    await expectViolation(
      t.db.delete(rooms).where(eq(rooms.id, tenancy.roomId)),
      FOREIGN_KEY_VIOLATION,
      'tenancies_room_id_rooms_id_fk',
    );
  });

  it('deletes a room with only photos, amenities and tags, and takes them with it', async () => {
    const room = await createRoom(t.db);
    await createPhoto(t.db, { roomId: room.id, isCover: true });
    await createPhoto(t.db, { roomId: room.id });
    const amenity = await createAmenity(t.db);
    const tag = await createRoomTag(t.db);
    await t.db.insert(roomAmenities).values({ roomId: room.id, amenityId: amenity.id });
    await t.db.insert(roomTagAssignments).values({ roomId: room.id, tagId: tag.id });

    await t.db.delete(rooms).where(eq(rooms.id, room.id));

    expect(await t.db.select().from(photos).where(eq(photos.roomId, room.id))).toEqual([]);
    expect(await t.db.select().from(roomAmenities)).toEqual([]);
    expect(await t.db.select().from(roomTagAssignments)).toEqual([]);
  });

  it('refuses to delete a floor or a room type that still has rooms', async () => {
    const room = await createRoom(t.db);
    await expectViolation(
      t.db.delete(floors).where(eq(floors.id, room.floorId)),
      FOREIGN_KEY_VIOLATION,
      'rooms_floor_id_floors_id_fk',
    );
    await expectViolation(
      t.db.delete(roomTypes).where(eq(roomTypes.id, room.roomTypeId)),
      FOREIGN_KEY_VIOLATION,
      'rooms_room_type_id_room_types_id_fk',
    );
  });

  it('deletes a room type with its own photos and move-in fees (CASCADE)', async () => {
    const roomType = await createRoomType(t.db);
    await createPhoto(t.db, { roomId: null, roomTypeId: roomType.id, isCover: true });
    await t.db
      .insert(moveInFees)
      .values({ labelTh: 'ค่าทำความสะอาด', amountSatang: 50_000, roomTypeId: roomType.id });

    await t.db.delete(roomTypes).where(eq(roomTypes.id, roomType.id));

    expect(await t.db.select().from(photos)).toEqual([]);
    expect(await t.db.select().from(moveInFees)).toEqual([]);
  });
});

describe('bookings', () => {
  it('allows one active booking per room (R1/AC-10, bookings_one_active_per_room_uq)', async () => {
    const first = await createBooking(t.db);
    await expectViolation(
      createBooking(t.db, { roomId: first.roomId }),
      UNIQUE_VIOLATION,
      'bookings_one_active_per_room_uq',
    );
    await t.db.update(bookings).set({ status: 'APPROVED' }).where(eq(bookings.id, first.id));
    await expectViolation(
      createBooking(t.db, { roomId: first.roomId, status: 'APPROVED' }),
      UNIQUE_VIOLATION,
      'bookings_one_active_per_room_uq',
    );
  });

  it.each([
    { status: 'REJECTED', rejectReason: 'ห้องไม่ว่าง' },
    { status: 'CANCELLED', cancelReason: 'เปลี่ยนใจ' },
    { status: 'EXPIRED' },
    { status: 'CHECKED_IN' },
  ] as const)('frees the room for a new booking once one is $status', async (finished) => {
    const first = await createBooking(t.db, finished);
    await expect(createBooking(t.db, { roomId: first.roomId })).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('allows one active booking per email, ignoring case (AC-11, bookings_one_active_per_email_uq)', async () => {
    await createBooking(t.db, { contactEmail: 'A@x.com' });
    await expectViolation(
      createBooking(t.db, { contactEmail: 'a@x.com' }),
      UNIQUE_VIOLATION,
      'bookings_one_active_per_email_uq',
    );
  });

  it('lets the same email book again after its booking ends', async () => {
    const first = await createBooking(t.db, { contactEmail: 'a@x.com' });
    await t.db
      .update(bookings)
      .set({ status: 'CANCELLED', cancelReason: 'เปลี่ยนใจ' })
      .where(eq(bookings.id, first.id));
    await expect(createBooking(t.db, { contactEmail: 'A@x.com' })).resolves.toBeDefined();
  });

  it('requires a reason to reject (bookings_reject_reason_ck)', async () => {
    await expectViolation(
      createBooking(t.db, { status: 'REJECTED' }),
      CHECK_VIOLATION,
      'bookings_reject_reason_ck',
    );
  });

  it('requires the admin who created an ADMIN booking (bookings_admin_source_ck)', async () => {
    await expectViolation(
      createBooking(t.db, { source: 'ADMIN' }),
      CHECK_VIOLATION,
      'bookings_admin_source_ck',
    );
    const admin = await createAdmin(t.db);
    await expect(
      createBooking(t.db, {
        source: 'ADMIN',
        createdByAdminId: admin.id,
        consentAt: null,
        emailVerifiedAt: null,
      }),
    ).resolves.toMatchObject({ source: 'ADMIN', emailVerifiedAt: null });
  });

  it.each(['WEB', 'VISIT'] as const)(
    'requires consent and a verified email for a %s booking (bookings_guest_verified_ck)',
    async (source) => {
      await expectViolation(
        createBooking(t.db, { source, emailVerifiedAt: null }),
        CHECK_VIOLATION,
        'bookings_guest_verified_ck',
      );
      await expectViolation(
        createBooking(t.db, { source, consentAt: null }),
        CHECK_VIOLATION,
        'bookings_guest_verified_ck',
      );
    },
  );

  it('requires a hold time on a PENDING booking (bookings_pending_hold_ck)', async () => {
    await expectViolation(
      createBooking(t.db, { holdExpiresAt: null }),
      CHECK_VIOLATION,
      'bookings_pending_hold_ck',
    );
    await expect(
      createBooking(t.db, { status: 'APPROVED', holdExpiresAt: null }),
    ).resolves.toBeDefined();
  });

  it('stores phones only as 0XXXXXXXXX (bookings_contact_phone_ck)', async () => {
    await expectViolation(
      createBooking(t.db, { contactPhone: '+66812345678' }),
      CHECK_VIOLATION,
      'bookings_contact_phone_ck',
    );
  });

  it('rejects negative quoted amounts', async () => {
    await expectViolation(
      createBooking(t.db, { quotedRentSatang: -1 }),
      CHECK_VIOLATION,
      'bookings_quoted_rent_satang_ck',
    );
    await expectViolation(
      createBooking(t.db, { quotedDepositSatang: -1 }),
      CHECK_VIOLATION,
      'bookings_quoted_deposit_satang_ck',
    );
  });
});

describe('tenancies', () => {
  it('allows one ACTIVE tenancy per room (R3, tenancies_one_active_per_room_uq)', async () => {
    const first = await createTenancy(t.db);
    await expectViolation(
      createTenancy(t.db, { roomId: first.roomId }),
      UNIQUE_VIOLATION,
      'tenancies_one_active_per_room_uq',
    );
  });

  it('allows one ACTIVE tenancy per user (R3, tenancies_one_active_per_user_uq)', async () => {
    const first = await createTenancy(t.db);
    await expectViolation(
      createTenancy(t.db, { userId: first.userId }),
      UNIQUE_VIOLATION,
      'tenancies_one_active_per_user_uq',
    );
  });

  it('does not count ENDED tenancies', async () => {
    const ended = await createTenancy(t.db, { status: 'ENDED', endDate: '2027-06-30' });
    await expect(
      createTenancy(t.db, { roomId: ended.roomId, userId: ended.userId }),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it('has an end date exactly when ENDED (tenancies_end_date_status_ck)', async () => {
    await expectViolation(
      createTenancy(t.db, { status: 'ENDED' }),
      CHECK_VIOLATION,
      'tenancies_end_date_status_ck',
    );
    await expectViolation(
      createTenancy(t.db, { endDate: '2027-06-30' }),
      CHECK_VIOLATION,
      'tenancies_end_date_status_ck',
    );
  });

  it('does not end before it starts (tenancies_dates_ck)', async () => {
    await expectViolation(
      createTenancy(t.db, { status: 'ENDED', startDate: '2027-01-01', endDate: '2026-12-31' }),
      CHECK_VIOLATION,
      'tenancies_dates_ck',
    );
  });

  it('checks in a booking at most once (tenancies_booking_uq)', async () => {
    const booking = await createBooking(t.db, { status: 'CHECKED_IN' });
    await createTenancy(t.db, {
      roomId: booking.roomId,
      bookingId: booking.id,
      status: 'ENDED',
      endDate: '2027-06-30',
    });
    await expectViolation(
      createTenancy(t.db, { roomId: booking.roomId, bookingId: booking.id }),
      UNIQUE_VIOLATION,
      'tenancies_booking_uq',
    );
  });

  it('rejects negative money and meter readings', async () => {
    await expectViolation(
      createTenancy(t.db, { monthlyRentSatang: -1 }),
      CHECK_VIOLATION,
      'tenancies_monthly_rent_satang_ck',
    );
    await expectViolation(
      createTenancy(t.db, { depositSatang: -1 }),
      CHECK_VIOLATION,
      'tenancies_deposit_satang_ck',
    );
    await expectViolation(
      createTenancy(t.db, { startElectricReading: -1 }),
      CHECK_VIOLATION,
      'tenancies_start_readings_ck',
    );
  });

  it('keeps users and bookings that tenancies point to (RESTRICT)', async () => {
    const tenancy = await createTenancy(t.db);
    await expectViolation(
      t.db.delete(users).where(eq(users.id, tenancy.userId)),
      FOREIGN_KEY_VIOLATION,
      'tenancies_user_id_users_id_fk',
    );
  });
});

describe('users', () => {
  it('treats emails that differ only in case as the same account (users_email_uq)', async () => {
    await createUser(t.db, { email: 'Somchai@Example.test' });
    await expectViolation(
      createUser(t.db, { email: 'somchai@example.test' }),
      UNIQUE_VIOLATION,
      'users_email_uq',
    );
  });

  it('stores phones only as 0XXXXXXXXX, and phone is optional (users_phone_ck)', async () => {
    await expectViolation(
      createUser(t.db, { phone: '812345678' }),
      CHECK_VIOLATION,
      'users_phone_ck',
    );
    await expect(createUser(t.db, { phone: null })).resolves.toMatchObject({ phone: null });
    await expect(createUser(t.db, { phone: '0812345678' })).resolves.toBeDefined();
  });

  it('starts without a password, active, and not forced to change it', async () => {
    const user = await createUser(t.db);
    expect(user).toMatchObject({ passwordHash: null, isActive: true, mustChangePassword: false });
  });
});

describe('files', () => {
  it.each(['PAYMENT_SLIP', 'MAINTENANCE_PHOTO'] as const)(
    'requires an owner for a %s (files_owner_ck)',
    async (kind) => {
      await expectViolation(createFile(t.db, { kind }), CHECK_VIOLATION, 'files_owner_ck');
      const owner = await createUser(t.db);
      await expect(createFile(t.db, { kind, ownerUserId: owner.id })).resolves.toBeDefined();
    },
  );

  it.each(['DEPOSIT_SLIP', 'ROOM_PHOTO', 'DORM_IMAGE'] as const)(
    'accepts a %s without an owner',
    async (kind) => {
      await expect(createFile(t.db, { kind, ownerUserId: null })).resolves.toMatchObject({
        kind,
        ownerUserId: null,
      });
    },
  );

  it('accepts 5,242,880 bytes but not one byte more, nor an empty file (files_size_bytes_ck)', async () => {
    await expect(createFile(t.db, { sizeBytes: 5_242_880 })).resolves.toBeDefined();
    await expectViolation(
      createFile(t.db, { sizeBytes: 5_242_881 }),
      CHECK_VIOLATION,
      'files_size_bytes_ck',
    );
    await expectViolation(
      createFile(t.db, { sizeBytes: 0 }),
      CHECK_VIOLATION,
      'files_size_bytes_ck',
    );
  });

  it('gives every file its own storage key (files_storage_key_uq)', async () => {
    const first = await createFile(t.db);
    await expectViolation(
      createFile(t.db, { storageKey: first.storageKey }),
      UNIQUE_VIOLATION,
      'files_storage_key_uq',
    );
  });

  it('stores sha256 as 64 lowercase hex characters (files_sha256_ck)', async () => {
    await expectViolation(createFile(t.db, { sha256: 'ABC' }), CHECK_VIOLATION, 'files_sha256_ck');
  });

  it('rejects zero or negative dimensions but allows none, for PDFs (files_dimensions_ck)', async () => {
    await expectViolation(createFile(t.db, { width: 0 }), CHECK_VIOLATION, 'files_dimensions_ck');
    await expect(
      createFile(t.db, {
        kind: 'DEPOSIT_SLIP',
        mime: 'application/pdf',
        width: null,
        height: null,
      }),
    ).resolves.toBeDefined();
  });

  it('keeps a deposit slip that a booking points to (RESTRICT)', async () => {
    const slip = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    await createBooking(t.db, { depositSlipFileId: slip.id });
    const error = await catchPgError(t.db.execute(sql`DELETE FROM files WHERE id = ${slip.id}`));
    expect(error).toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
      constraint: 'bookings_deposit_slip_file_id_files_id_fk',
    });
  });
});

describe('photos', () => {
  it('belongs to exactly one of a room or a room type (photos_target_ck)', async () => {
    const room = await createRoom(t.db);
    await expectViolation(
      createPhoto(t.db, { roomId: null, roomTypeId: null }),
      CHECK_VIOLATION,
      'photos_target_ck',
    );
    await expectViolation(
      createPhoto(t.db, { roomId: room.id, roomTypeId: room.roomTypeId }),
      CHECK_VIOLATION,
      'photos_target_ck',
    );
  });

  it('allows one cover per room (photos_room_cover_uq) and any number of other photos', async () => {
    const room = await createRoom(t.db);
    await createPhoto(t.db, { roomId: room.id, isCover: true });
    await createPhoto(t.db, { roomId: room.id });
    await createPhoto(t.db, { roomId: room.id });
    await expectViolation(
      createPhoto(t.db, { roomId: room.id, isCover: true }),
      UNIQUE_VIOLATION,
      'photos_room_cover_uq',
    );
  });

  it('allows one cover per room type (photos_room_type_cover_uq)', async () => {
    const roomType = await createRoomType(t.db);
    await createPhoto(t.db, { roomId: null, roomTypeId: roomType.id, isCover: true });
    await expectViolation(
      createPhoto(t.db, { roomId: null, roomTypeId: roomType.id, isCover: true }),
      UNIQUE_VIOLATION,
      'photos_room_type_cover_uq',
    );
  });

  it('uses each file for one photo only (photos_file_uq)', async () => {
    const photo = await createPhoto(t.db);
    await expectViolation(
      createPhoto(t.db, { fileId: photo.fileId }),
      UNIQUE_VIOLATION,
      'photos_file_uq',
    );
  });
});

describe('settings', () => {
  it('has the single default row from migration 0000', async () => {
    expect(await t.db.select().from(settings)).toEqual([
      expect.objectContaining({
        id: 1,
        dormName: '',
        holdHours: 48,
        waterRateSatang: 1800,
        electricRateSatang: 800,
        billIssueDay: 25,
        billDueDay: 5,
      }),
    ]);
  });

  it('cannot have a second row (settings_singleton_ck)', async () => {
    await expectViolation(
      t.db.insert(settings).values({ id: 2 }),
      CHECK_VIOLATION,
      'settings_singleton_ck',
    );
  });

  it.each([
    [{ holdHours: 0 }, 'settings_hold_hours_ck'],
    [{ holdHours: 169 }, 'settings_hold_hours_ck'],
    [{ billIssueDay: 29 }, 'settings_bill_issue_day_ck'],
    [{ billDueDay: 0 }, 'settings_bill_due_day_ck'],
    [{ waterRateSatang: -1 }, 'settings_water_rate_satang_ck'],
    [{ electricRateSatang: -1 }, 'settings_electric_rate_satang_ck'],
    [{ geoLat: 91 }, 'settings_geo_lat_ck'],
    [{ geoLng: -181 }, 'settings_geo_lng_ck'],
    [{ mapUrl: 'javascript:alert(1)' }, 'settings_map_url_ck'],
  ] as const)('rejects %o (%s)', async (values, constraint) => {
    await expectViolation(
      t.db.update(settings).set(values).where(eq(settings.id, 1)),
      CHECK_VIOLATION,
      constraint,
    );
  });

  it('accepts the limits of each range', async () => {
    await t.db
      .update(settings)
      .set({
        holdHours: 168,
        billIssueDay: 28,
        billDueDay: 1,
        geoLat: 13.756331,
        geoLng: 100.501762,
      })
      .where(eq(settings.id, 1));
    expect(await t.db.select().from(settings)).toEqual([
      expect.objectContaining({ holdHours: 168, geoLat: 13.756331, geoLng: 100.501762 }),
    ]);
  });

  it('sets updated_at from the database clock on update', async () => {
    const [before] = await t.db.select({ updatedAt: settings.updatedAt }).from(settings);
    await t.db.execute(sql`SELECT pg_sleep(0.01)`);
    const [after] = await t.db
      .update(settings)
      .set({ dormName: 'หอทดสอบ' })
      .where(eq(settings.id, 1))
      .returning({ updatedAt: settings.updatedAt });
    expect(after?.updatedAt.getTime()).toBeGreaterThan(before?.updatedAt.getTime() ?? Infinity);
  });
});

describe('dorm profile, floors, room types and catalog', () => {
  it('keeps move-in fees in whole baht and not negative', async () => {
    await expectViolation(
      t.db.insert(moveInFees).values({ labelTh: 'ค่าทำความสะอาด', amountSatang: 150_050 }),
      CHECK_VIOLATION,
      'move_in_fees_amount_whole_baht_ck',
    );
    await expectViolation(
      t.db.insert(moveInFees).values({ labelTh: 'ส่วนลด', amountSatang: -100 }),
      CHECK_VIOLATION,
      'move_in_fees_amount_satang_ck',
    );
  });

  it('requires alt text on hero images (dorm_images_alt_text_ck)', async () => {
    const file = await createFile(t.db, { kind: 'DORM_IMAGE' });
    await expectViolation(
      t.db.insert(dormImages).values({ fileId: file.id, altText: '   ' }),
      CHECK_VIOLATION,
      'dorm_images_alt_text_ck',
    );
  });

  it('rejects a negative distance (nearby_places_distance_m_ck)', async () => {
    await expectViolation(
      t.db.insert(nearbyPlaces).values({ nameTh: 'ร้านสะดวกซื้อ', category: 'shop', distanceM: -1 }),
      CHECK_VIOLATION,
      'nearby_places_distance_m_ck',
    );
  });

  it('allows one live floor per number (floors_number_active_uq)', async () => {
    const floor = await createFloor(t.db, { number: 6 });
    await expectViolation(
      createFloor(t.db, { number: 6 }),
      UNIQUE_VIOLATION,
      'floors_number_active_uq',
    );
    await t.db
      .update(floors)
      .set({ archivedAt: sql`now()` })
      .where(eq(floors.id, floor.id));
    await expect(createFloor(t.db, { number: 6 })).resolves.toBeDefined();
  });

  it('gives room types a unique slug code and https tours', async () => {
    await createRoomType(t.db, { code: 'air-24' });
    await expectViolation(
      createRoomType(t.db, { code: 'air-24' }),
      UNIQUE_VIOLATION,
      'room_types_code_uq',
    );
    await expectViolation(
      createRoomType(t.db, { code: 'Air 24' }),
      CHECK_VIOLATION,
      'room_types_code_ck',
    );
    await expectViolation(
      createRoomType(t.db, { tourUrl: 'http://example.test/360' }),
      CHECK_VIOLATION,
      'room_types_tour_url_ck',
    );
  });

  it('gives amenities a unique code (amenities_code_uq)', async () => {
    await createAmenity(t.db, { code: 'wifi' });
    await expectViolation(
      createAmenity(t.db, { code: 'wifi' }),
      UNIQUE_VIOLATION,
      'amenities_code_uq',
    );
  });

  it('assigns an amenity or a tag to a room or room type once (composite primary keys)', async () => {
    const room = await createRoom(t.db);
    const amenity = await createAmenity(t.db);
    const tag = await createRoomTag(t.db);
    await t.db.insert(roomAmenities).values({ roomId: room.id, amenityId: amenity.id });
    await t.db.insert(roomTagAssignments).values({ roomId: room.id, tagId: tag.id });
    await t.db
      .insert(roomTypeAmenities)
      .values({ roomTypeId: room.roomTypeId, amenityId: amenity.id });
    await expectViolation(
      t.db.insert(roomTypeAmenities).values({ roomTypeId: room.roomTypeId, amenityId: amenity.id }),
      UNIQUE_VIOLATION,
      'room_type_amenities_pk',
    );
    await expectViolation(
      t.db.insert(roomAmenities).values({ roomId: room.id, amenityId: amenity.id }),
      UNIQUE_VIOLATION,
      'room_amenities_pk',
    );
    await expectViolation(
      t.db.insert(roomTagAssignments).values({ roomId: room.id, tagId: tag.id }),
      UNIQUE_VIOLATION,
      'room_tag_assignments_pk',
    );
  });
});

describe('tenancy history', () => {
  it('keeps tenancies with their booking (tenancies_booking_id_bookings_id_fk)', async () => {
    const booking = await createBooking(t.db, { status: 'CHECKED_IN' });
    await createTenancy(t.db, { roomId: booking.roomId, bookingId: booking.id });
    await expectViolation(
      t.db.delete(bookings).where(eq(bookings.id, booking.id)),
      FOREIGN_KEY_VIOLATION,
      'tenancies_booking_id_bookings_id_fk',
    );
    expect(await t.db.select().from(tenancies)).toHaveLength(1);
  });
});
