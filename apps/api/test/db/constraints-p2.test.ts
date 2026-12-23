import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  auditLogs,
  blocklistEntries,
  bookerSessions,
  bookings,
  emailVerifications,
  files,
  jobHeartbeats,
  manageTokens,
  notificationDeliveries,
  notifications,
  passwordTokens,
  rateEvents,
  rooms,
  sessions,
  settings,
  users,
  visitClosures,
  visitHours,
  visitRooms,
  visits,
} from '../../src/db/schema';
import { createLogger } from '../../src/log';
import { catchPgError, PG_ERROR, useTestDb } from '../db';
import {
  createAdmin,
  createBooking,
  createFile,
  createOutboxEvent,
  createRoom,
  createUser,
  createVisit,
  createVisitSlot,
} from '../factories';

const t = useTestDb();

const { UNIQUE_VIOLATION, CHECK_VIOLATION, FOREIGN_KEY_VIOLATION } = PG_ERROR;

/** Expects `action` to fail on `constraint` with `code`. */
async function expectViolation(action: PromiseLike<unknown>, code: string, constraint: string) {
  const error = await catchPgError(action);
  expect({ code: error.code, constraint: error.constraint }).toEqual({ code, constraint });
}

/** What the app stores of a random token: its sha256, never the token. */
const newHash = () => createHash('sha256').update(randomBytes(32)).digest('hex');
/** A token as a link or cookie carries it. */
const newRawToken = () => randomBytes(32).toString('base64url');
const inOneHour = sql`now() + interval '1 hour'`;

const insertSession = (userId: string, id = newHash()) =>
  t.db.insert(sessions).values({ id, userId, expiresAt: inOneHour });

describe('sessions and password tokens', () => {
  it('delete the sessions and password tokens of a deleted user', async () => {
    const user = await createUser(t.db);
    const other = await createUser(t.db);
    for (const userId of [user.id, other.id]) {
      await insertSession(userId);
      await t.db
        .insert(passwordTokens)
        .values({ userId, purpose: 'SET', tokenHash: newHash(), expiresAt: inOneHour });
    }

    await t.db.delete(users).where(eq(users.id, user.id));

    expect(await t.db.select({ userId: sessions.userId }).from(sessions)).toEqual([
      { userId: other.id },
    ]);
    expect(await t.db.select({ userId: passwordTokens.userId }).from(passwordTokens)).toEqual([
      { userId: other.id },
    ]);
  });

  it('reject a password token hash that exists already (password_tokens_token_hash_uq)', async () => {
    const { id: userId } = await createUser(t.db);
    const insert = (tokenHash: string) =>
      t.db
        .insert(passwordTokens)
        .values({ userId, purpose: 'RESET', tokenHash, expiresAt: inOneHour });
    const tokenHash = newHash();
    await insert(tokenHash);
    await expectViolation(insert(tokenHash), UNIQUE_VIOLATION, 'password_tokens_token_hash_uq');
  });
});

describe('secrets are stored as hashes only', () => {
  it('rejects a raw token or code in every column that holds a hash', async () => {
    const { id: userId } = await createUser(t.db);
    const { id: bookingId } = await createBooking(t.db);
    const raw = newRawToken();
    const verification = { purpose: 'LOOKUP', email: 'a@example.test', ipHmac: newHash() } as const;

    await expectViolation(insertSession(userId, raw), CHECK_VIOLATION, 'sessions_id_ck');
    await expectViolation(
      t.db
        .insert(bookerSessions)
        .values({ id: raw, email: 'a@example.test', scope: 'EMAIL', expiresAt: inOneHour }),
      CHECK_VIOLATION,
      'booker_sessions_id_ck',
    );
    await expectViolation(
      t.db
        .insert(passwordTokens)
        .values({ userId, purpose: 'SET', tokenHash: raw, expiresAt: inOneHour }),
      CHECK_VIOLATION,
      'password_tokens_token_hash_ck',
    );
    await expectViolation(
      t.db.insert(manageTokens).values({ tokenHash: raw, bookingId }),
      CHECK_VIOLATION,
      'manage_tokens_token_hash_ck',
    );
    await expectViolation(
      t.db.insert(rateEvents).values({ kind: 'LOGIN_FAIL', keyHmac: 'a@example.test' }),
      CHECK_VIOLATION,
      'rate_events_key_hmac_ck',
    );
    await expectViolation(
      t.db
        .insert(emailVerifications)
        .values({ ...verification, codeHmac: '493817', codeExpiresAt: inOneHour }),
      CHECK_VIOLATION,
      'email_verifications_code_hmac_ck',
    );
    await expectViolation(
      t.db
        .insert(emailVerifications)
        .values({ ...verification, linkTokenHash: raw, linkExpiresAt: inOneHour }),
      CHECK_VIOLATION,
      'email_verifications_link_token_hash_ck',
    );
    await expectViolation(
      t.db.insert(emailVerifications).values({ ...verification, ipHmac: '203.0.113.7' }),
      CHECK_VIOLATION,
      'email_verifications_ip_hmac_ck',
    );
  });
});

describe('email verifications', () => {
  const insert = (values: Partial<typeof emailVerifications.$inferInsert> = {}) =>
    t.db
      .insert(emailVerifications)
      .values({ purpose: 'BOOKING', email: 'a@example.test', ipHmac: newHash(), ...values })
      .returning();

  it('start unsent, with no code, no link and no failed attempts', async () => {
    const [row] = await insert({ payload: { roomNumber: '301' } });
    expect(row).toMatchObject({
      payload: { roomNumber: '301' },
      codeHmac: null,
      linkTokenHash: null,
      failedAttempts: 0,
      sendsCount: 0,
      isDecoy: false,
      consumedAt: null,
    });
  });

  it('accept 5 failed attempts but not 6 (email_verifications_failed_attempts_ck)', async () => {
    await expect(insert({ failedAttempts: 5 })).resolves.toHaveLength(1);
    await expectViolation(
      insert({ failedAttempts: 6 }),
      CHECK_VIOLATION,
      'email_verifications_failed_attempts_ck',
    );
    await expectViolation(
      insert({ failedAttempts: -1 }),
      CHECK_VIOLATION,
      'email_verifications_failed_attempts_ck',
    );
  });

  it('reject a link token hash that exists already (email_verifications_link_token_hash_uq)', async () => {
    const linkTokenHash = newHash();
    await insert({ linkTokenHash, linkExpiresAt: new Date() });
    await expectViolation(
      insert({ linkTokenHash, linkExpiresAt: new Date() }),
      UNIQUE_VIOLATION,
      'email_verifications_link_token_hash_uq',
    );
  });

  it('reject a code or link that never expires', async () => {
    await expectViolation(
      insert({ codeHmac: newHash() }),
      CHECK_VIOLATION,
      'email_verifications_code_expiry_ck',
    );
    await expectViolation(
      insert({ linkTokenHash: newHash() }),
      CHECK_VIOLATION,
      'email_verifications_link_expiry_ck',
    );
  });

  it('must drop the form data once used (email_verifications_consumed_payload_ck)', async () => {
    const [row] = await insert({ payload: { contactName: 'ทดสอบ' } });
    const consume = (values: { payload?: null }) =>
      t.db
        .update(emailVerifications)
        .set({ consumedAt: sql`now()`, ...values })
        .where(eq(emailVerifications.id, row!.id));
    await expectViolation(consume({}), CHECK_VIOLATION, 'email_verifications_consumed_payload_ck');
    await expect(consume({ payload: null })).resolves.toBeDefined();
  });

  it('lose the reference, not the row, when the slip file is deleted', async () => {
    const file = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    await insert({ depositSlipFileId: file.id });
    await t.db.delete(files).where(eq(files.id, file.id));
    expect(
      await t.db.select({ slip: emailVerifications.depositSlipFileId }).from(emailVerifications),
    ).toEqual([{ slip: null }]);
  });
});

describe('manage tokens and booker sessions', () => {
  it('a manage token opens exactly one booking or visit (manage_tokens_target_ck)', async () => {
    const { id: bookingId } = await createBooking(t.db);
    const { id: visitId } = await createVisit(t.db);
    const insert = (target: { bookingId?: string; visitId?: string }) =>
      t.db.insert(manageTokens).values({ tokenHash: newHash(), ...target });

    await expectViolation(insert({}), CHECK_VIOLATION, 'manage_tokens_target_ck');
    await expectViolation(
      insert({ bookingId, visitId }),
      CHECK_VIOLATION,
      'manage_tokens_target_ck',
    );
    await expect(insert({ bookingId })).resolves.toBeDefined();
    await expect(insert({ visitId })).resolves.toBeDefined();
  });

  it('reject a manage token hash that exists already (manage_tokens_token_hash_uq)', async () => {
    const { id: bookingId } = await createBooking(t.db);
    const tokenHash = newHash();
    await t.db.insert(manageTokens).values({ tokenHash, bookingId });
    await expectViolation(
      t.db.insert(manageTokens).values({ tokenHash, bookingId }),
      UNIQUE_VIOLATION,
      'manage_tokens_token_hash_uq',
    );
  });

  it('an ITEM session names one item, an EMAIL session none (booker_sessions_scope_ck)', async () => {
    const { id: bookingId } = await createBooking(t.db);
    const { id: visitId } = await createVisit(t.db);
    const insert = (
      scope: 'EMAIL' | 'ITEM',
      target: { bookingId?: string; visitId?: string } = {},
    ) =>
      t.db.insert(bookerSessions).values({
        id: newHash(),
        email: 'a@example.test',
        scope,
        expiresAt: inOneHour,
        ...target,
      });

    for (const invalid of [
      insert('ITEM'),
      insert('ITEM', { bookingId, visitId }),
      insert('EMAIL', { bookingId }),
      insert('EMAIL', { visitId }),
    ]) {
      await expectViolation(invalid, CHECK_VIOLATION, 'booker_sessions_scope_ck');
    }
    await expect(insert('EMAIL')).resolves.toBeDefined();
    await expect(insert('ITEM', { bookingId })).resolves.toBeDefined();
    await expect(insert('ITEM', { visitId })).resolves.toBeDefined();
  });
});

describe('blocklist', () => {
  it('blocks a value once at a time and keeps the history (blocklist_entries_active_uq)', async () => {
    const admin = await createAdmin(t.db);
    const block = (kind: 'EMAIL' | 'PHONE', value: string) =>
      t.db
        .insert(blocklistEntries)
        .values({ kind, value, reason: 'จองแล้วไม่มา', createdBy: admin.id });

    await block('EMAIL', 'spam@example.test');
    await block('PHONE', '0891234567');
    await expectViolation(
      block('EMAIL', 'spam@example.test'),
      UNIQUE_VIOLATION,
      'blocklist_entries_active_uq',
    );

    await t.db
      .update(blocklistEntries)
      .set({ removedAt: sql`now()`, removedBy: admin.id, removeReason: 'คุยกันแล้ว' })
      .where(eq(blocklistEntries.value, 'spam@example.test'));
    await expect(block('EMAIL', 'spam@example.test')).resolves.toBeDefined();
    expect(await t.db.$count(blocklistEntries)).toBe(3);
  });
});

describe('visits', () => {
  it('reject a second slot at the same time (visit_slots_starts_at_uq)', async () => {
    const slot = await createVisitSlot(t.db);
    await expectViolation(
      createVisitSlot(t.db, { startsAt: slot.startsAt, endsAt: slot.endsAt }),
      UNIQUE_VIOLATION,
      'visit_slots_starts_at_uq',
    );
  });

  it('reject a slot that ends when it starts (visit_slots_times_ck)', async () => {
    const at = new Date('2099-06-01T03:00:00Z');
    await expectViolation(
      createVisitSlot(t.db, { startsAt: at, endsAt: at }),
      CHECK_VIOLATION,
      'visit_slots_times_ck',
    );
  });

  it('reject opening hours that end at or before their start, and unknown weekdays', async () => {
    const insert = (weekday: number, startTime: string, endTime: string) =>
      t.db.insert(visitHours).values({ weekday, startTime, endTime });
    await expect(insert(0, '10:00', '17:00')).resolves.toBeDefined();
    await expect(insert(6, '10:00', '17:00')).resolves.toBeDefined();
    await expectViolation(insert(1, '10:00', '10:00'), CHECK_VIOLATION, 'visit_hours_times_ck');
    await expectViolation(insert(1, '17:00', '10:00'), CHECK_VIOLATION, 'visit_hours_times_ck');
    await expectViolation(insert(7, '10:00', '17:00'), CHECK_VIOLATION, 'visit_hours_weekday_ck');
    await expectViolation(insert(-1, '10:00', '17:00'), CHECK_VIOLATION, 'visit_hours_weekday_ck');
  });

  it('reject closing the same day twice (visit_closures_date_uq)', async () => {
    await t.db.insert(visitClosures).values({ date: '2027-04-13', note: 'สงกรานต์' });
    await expectViolation(
      t.db.insert(visitClosures).values({ date: '2027-04-13' }),
      UNIQUE_VIOLATION,
      'visit_closures_date_uq',
    );
  });

  it('refuse to delete a room that is in a visit (visit_rooms_room_id_rooms_id_fk)', async () => {
    const room = await createRoom(t.db);
    const visit = await createVisit(t.db, { status: 'CANCELLED' });
    await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
    await expectViolation(
      t.db.delete(rooms).where(eq(rooms.id, room.id)),
      FOREIGN_KEY_VIOLATION,
      'visit_rooms_room_id_rooms_id_fk',
    );

    await t.db.delete(visits).where(eq(visits.id, visit.id));
    expect(await t.db.$count(visitRooms)).toBe(0);
    await expect(t.db.delete(rooms).where(eq(rooms.id, room.id))).resolves.toBeDefined();
  });

  it('do not change the status of their rooms (AC-55)', async () => {
    const room = await createRoom(t.db);
    const visit = await createVisit(t.db, { status: 'CONFIRMED' });
    await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
    const { rows } = await t.pool.query('SELECT status FROM room_status_view WHERE room_id = $1', [
      room.id,
    ]);
    expect(rows).toEqual([{ status: 'AVAILABLE' }]);
  });

  it('are what bookings.visit_id refers to (bookings_visit_fk)', async () => {
    const visit = await createVisit(t.db, { status: 'ATTENDED' });
    const booking = await createBooking(t.db, { source: 'VISIT', visitId: visit.id });
    await t.db.update(visits).set({ bookingId: booking.id }).where(eq(visits.id, visit.id));
    await expectViolation(
      t.db.update(bookings).set({ visitId: randomUUID() }).where(eq(bookings.id, booking.id)),
      FOREIGN_KEY_VIOLATION,
      'bookings_visit_fk',
    );
  });
});

describe('outbox, deliveries, notifications, audit log and heartbeats', () => {
  it('an event goes to each channel once (notification_deliveries_event_channel_uq)', async () => {
    const { id: eventId } = await createOutboxEvent(t.db);
    const deliver = (channel: string) =>
      t.db.insert(notificationDeliveries).values({ eventId, channel }).returning();
    expect(await deliver('in-app')).toMatchObject([{ status: 'PENDING', attempts: 0 }]);
    await deliver('email-admin');
    await expectViolation(
      deliver('in-app'),
      UNIQUE_VIOLATION,
      'notification_deliveries_event_channel_uq',
    );
  });

  it('an event notifies each admin once (notifications_event_recipient_uq)', async () => {
    const { id: eventId } = await createOutboxEvent(t.db);
    const notify = (recipientUserId: string) =>
      t.db.insert(notifications).values({
        recipientUserId,
        eventId,
        type: 'BOOKING_CREATED',
        title: 'มีการจองใหม่ ห้อง 301',
        linkPath: '/admin/bookings',
      });
    const admin = await createAdmin(t.db);
    await notify(admin.id);
    await notify((await createAdmin(t.db)).id);
    await expectViolation(notify(admin.id), UNIQUE_VIOLATION, 'notifications_event_recipient_uq');
  });

  it('event ids count up, and an event or audit row needs no entity id', async () => {
    const first = await createOutboxEvent(t.db);
    const second = await createOutboxEvent(t.db, { type: 'MAIL_CAP_REACHED', entityId: null });
    expect(second.id).toBeGreaterThan(first.id);
    expect(second.processedAt).toBeNull();

    await t.db
      .insert(auditLogs)
      .values({ actorKind: 'SYSTEM', action: 'settings.update', entity: 'settings' });
    expect(await t.db.$count(auditLogs)).toBe(1);
  });

  it('a job has one heartbeat row', async () => {
    const beat = () => t.db.insert(jobHeartbeats).values({ name: 'hold-sweep' });
    await beat();
    await expectViolation(beat(), UNIQUE_VIOLATION, 'job_heartbeats_pkey');
  });
});

describe('settings added in 0002', () => {
  const update = (values: Partial<typeof settings.$inferInsert>) =>
    t.db.update(settings).set(values).where(eq(settings.id, 1));

  it('default to the values of the plan', async () => {
    const [row] = await t.db.select().from(settings);
    expect(row).toMatchObject({
      paymentAccountName: null,
      paymentBankName: null,
      paymentAccountNumber: null,
      promptpayId: null,
      paymentQrFileId: null,
      requireDepositSlip: false,
      bookingRequestsPerDay: 3,
      visitsEnabled: false,
      visitSlotMinutes: 30,
      visitCapacityPerSlot: 2,
      visitHorizonDays: 14,
    });
  });

  it.each(['0891234567', '1234567890123', '123456789012345'])(
    'accept the PromptPay id %s (phone, national id or e-wallet)',
    async (promptpayId) => {
      await expect(update({ promptpayId })).resolves.toBeDefined();
    },
  );

  it.each(['', '089123456', '1891234567', '089-123-4567', '12345678901234', '08912345678901234'])(
    'reject the PromptPay id %j (settings_promptpay_id_ck)',
    async (promptpayId) => {
      await expectViolation(update({ promptpayId }), CHECK_VIOLATION, 'settings_promptpay_id_ck');
    },
  );

  it('accept only digits and dashes in the account number', async () => {
    await expect(update({ paymentAccountNumber: '123-4-56789-0' })).resolves.toBeDefined();
    for (const paymentAccountNumber of ['12345', '123 456 789', '1'.repeat(21)]) {
      await expectViolation(
        update({ paymentAccountNumber }),
        CHECK_VIOLATION,
        'settings_payment_account_number_ck',
      );
    }
  });

  it.each([
    ['bookingRequestsPerDay', 1, 20, 'settings_booking_requests_per_day_ck'],
    ['visitSlotMinutes', 15, 180, 'settings_visit_slot_minutes_ck'],
    ['visitCapacityPerSlot', 1, 20, 'settings_visit_capacity_per_slot_ck'],
    ['visitHorizonDays', 1, 60, 'settings_visit_horizon_days_ck'],
  ] as const)('keep %s between %i and %i', async (column, min, max, constraint) => {
    await expect(update({ [column]: min })).resolves.toBeDefined();
    await expect(update({ [column]: max })).resolves.toBeDefined();
    await expectViolation(update({ [column]: min - 1 }), CHECK_VIOLATION, constraint);
    await expectViolation(update({ [column]: max + 1 }), CHECK_VIOLATION, constraint);
  });

  it('take a PAYMENT_QR file, which has no owner, and forget it when it is deleted', async () => {
    const file = await createFile(t.db, { kind: 'PAYMENT_QR' });
    await update({ paymentQrFileId: file.id });
    await t.db.delete(files).where(eq(files.id, file.id));
    expect(await t.db.select({ qr: settings.paymentQrFileId }).from(settings)).toEqual([
      { qr: null },
    ]);
  });
});

describe('logging errors and rows of the 0002 tables (no PII in logs)', () => {
  const EMAIL = 'pii-sentinel@example.test';

  function captureLogs() {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      destination: { write: (line: string) => void lines.push(line) },
    });
    return { logger, text: () => lines.join('') };
  }

  it('keeps the blocked value and the form data out of the log', async () => {
    const admin = await createAdmin(t.db);
    const entry = { kind: 'EMAIL', value: EMAIL, reason: 'x', createdBy: admin.id } as const;
    const [blocked] = await t.db.insert(blocklistEntries).values(entry).returning();
    const [pending] = await t.db
      .insert(emailVerifications)
      .values({
        purpose: 'BOOKING',
        email: EMAIL,
        payload: { name: 'ชื่อ-SENTINEL' },
        ipHmac: newHash(),
      })
      .returning();
    const duplicate = await t.db
      .insert(blocklistEntries)
      .values(entry)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    const invalid = await t.db
      .update(emailVerifications)
      .set({ failedAttempts: 6 })
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    const { logger, text } = captureLogs();
    logger.info({ blocked, pending }, 'rows');
    logger.error({ err: duplicate }, 'insert failed');
    logger.error({ err: invalid }, 'update failed');

    expect(text()).toContain('blocklist_entries_active_uq');
    expect(text()).toContain('email_verifications_failed_attempts_ck');
    expect(text()).not.toContain('SENTINEL');
    expect(text()).not.toContain(EMAIL);
    expect(text()).not.toContain(pending!.ipHmac);
  });
});
