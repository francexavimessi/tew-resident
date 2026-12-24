import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bookings,
  emailVerifications,
  manageTokens,
  notificationDeliveries,
  notifications,
  outboxEvents,
  passwordTokens,
  settings,
  visitRooms,
  visits,
} from '../src/db/schema';
import { createLogger } from '../src/log';
import type { SessionUser } from '../src/modules/auth/session';
import { createDispatcher, MAX_ATTEMPTS } from '../src/modules/notifications/dispatcher';
import { createOutboxLoop, type OutboxLoop } from '../src/modules/notifications/loop';
import { recordEvent, type OutboxEventInput } from '../src/modules/notifications/outbox';
import { createUsersService } from '../src/modules/users/service';
import { hashToken, hashVerificationCode } from '../src/security/tokens';
import { useTestDb } from './db';
import { holdOpen, untilBlockedBy } from './domain';
import {
  createAdmin,
  createBooking,
  createOutboxEvent,
  createRoom,
  createUser,
  createVisit,
  createVisitSlot,
} from './factories';
import {
  codeIn,
  connectionLost,
  createTestNotifications,
  refusedByServer,
  TEST_HMAC_KEY,
  TEST_SITE_URL,
  tokenIn,
} from './mail-capture';

const t = useTestDb();

const ADMIN_EMAIL = 'dorm-admin@example.test';
const BOOKER = {
  contactName: 'ชื่อ-SENTINEL',
  contactEmail: 'pii-sentinel@example.test',
  contactPhone: '0891234567',
};
const ANY_HMAC = 'a'.repeat(64);

const record = (event: OutboxEventInput) => t.db.transaction((tx) => recordEvent(tx, event));

async function setUpDorm() {
  await t.db
    .update(settings)
    .set({ dormName: 'หอทดสอบ', adminNotifyEmail: ADMIN_EMAIL, contactPhone: '021234567' });
}

async function createVerification(
  overrides: Partial<typeof emailVerifications.$inferInsert> = {},
): Promise<string> {
  const [row] = await t.db
    .insert(emailVerifications)
    .values({ purpose: 'BOOKING', email: BOOKER.contactEmail, ipHmac: ANY_HMAC, ...overrides })
    .returning();
  if (!row) throw new Error('no verification');
  return row.id;
}

const requestVerification = (entityId: string) =>
  record({ type: 'EMAIL_VERIFICATION_REQUESTED', entity: 'email_verification', entityId });

async function verification(id: string) {
  const [row] = await t.db.select().from(emailVerifications).where(eq(emailVerifications.id, id));
  if (!row) throw new Error('no verification');
  return row;
}

async function deliveries(): Promise<Record<string, typeof notificationDeliveries.$inferSelect>> {
  const rows = await t.db.select().from(notificationDeliveries);
  return Object.fromEntries(rows.map((row) => [row.channel, row]));
}

/**
 * Makes every waiting retry due, as if its time had come. A second ago, not now: the clock of the
 * database can step back by some milliseconds.
 */
const skipBackoff = () =>
  t.db.update(notificationDeliveries).set({ nextAttemptAt: sql`now() - interval '1 second'` });

/** All text of the tables that must stay free of secrets and personal data. */
async function outboxText(): Promise<string> {
  const rows = [
    await t.db.select().from(outboxEvents),
    await t.db.select().from(notificationDeliveries),
    await t.db.select().from(notifications),
  ];
  return JSON.stringify(rows);
}

describe('recordEvent', () => {
  it('is saved with the action, or not at all', async () => {
    const booking = await createBooking(t.db);
    const event = { type: 'BOOKING_APPROVED', entity: 'booking', entityId: booking.id } as const;
    await expect(
      t.db.transaction(async (tx) => {
        await recordEvent(tx, event);
        throw new Error('the action failed');
      }),
    ).rejects.toThrow('the action failed');
    expect(await t.db.select().from(outboxEvents)).toEqual([]);

    const admin = await createAdmin(t.db);
    await record({ ...event, actorUserId: admin.id });
    expect(await t.db.select().from(outboxEvents)).toMatchObject([
      { ...event, actorUserId: admin.id, processedAt: null },
    ]);
  });
});

describe('events to admins and bookers (AC-32, AC-47)', () => {
  it('BOOKING_CREATED: every active admin in-app, one admin email, one booker email', async () => {
    await setUpDorm();
    const [first, second] = [await createAdmin(t.db), await createAdmin(t.db)];
    await createAdmin(t.db, { isActive: false });
    await createUser(t.db);
    const room = await createRoom(t.db, { number: '301' });
    const booking = await createBooking(t.db, { ...BOOKER, roomId: room.id });
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });

    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toEqual({ events: 1, sent: 3, skipped: 0, retried: 0, failed: 0 });

    const bell = await t.db.select().from(notifications);
    expect(bell.map((row) => row.recipientUserId).sort()).toEqual([first.id, second.id].sort());
    expect(bell[0]).toMatchObject({
      type: 'BOOKING_CREATED',
      title: 'มีการจองใหม่ ห้อง 301',
      linkPath: `/admin/bookings?id=${booking.id}`,
      readAt: null,
    });

    expect(mail.messages).toHaveLength(2);
    const [toAdmin] = mail.to(ADMIN_EMAIL);
    expect(toAdmin?.text).toContain('301');
    expect(toAdmin?.text).toContain(`${TEST_SITE_URL}/admin/bookings?id=${booking.id}`);
    for (const value of Object.values(BOOKER)) expect(JSON.stringify(toAdmin)).not.toContain(value);

    const [toBooker] = mail.to(BOOKER.contactEmail);
    expect(toBooker?.text).toContain(`${TEST_SITE_URL}/my/bookings#m=`);
    const tokens = await t.db.select().from(manageTokens);
    expect(tokens).toMatchObject([
      { tokenHash: hashToken(tokenIn(toBooker)), bookingId: booking.id, revokedAt: null },
    ]);

    // Nothing is sent twice.
    expect(await runOnce()).toEqual({ events: 0, sent: 0, skipped: 0, retried: 0, failed: 0 });
    expect(mail.messages).toHaveLength(2);
  });

  it('VISIT_CREATED and VISIT_CANCELLED_BY_BOOKER tell the admins and the visitor', async () => {
    await setUpDorm();
    await createAdmin(t.db);
    const slot = await createVisitSlot(t.db, {
      startsAt: new Date('2026-12-20T03:00:00Z'),
      endsAt: new Date('2026-12-20T03:30:00Z'),
    });
    const visit = await createVisit(t.db, { ...BOOKER, slotId: slot.id });
    for (const number of ['302', '301']) {
      const room = await createRoom(t.db, { number });
      await t.db.insert(visitRooms).values({ visitId: visit.id, roomId: room.id });
    }
    const { mail, runOnce } = createTestNotifications(t.db);
    await record({ type: 'VISIT_CREATED', entity: 'visit', entityId: visit.id });
    await runOnce();
    await t.db.update(visits).set({ status: 'CANCELLED', cancelledBy: 'BOOKER' });
    await record({ type: 'VISIT_CANCELLED_BY_BOOKER', entity: 'visit', entityId: visit.id });
    await runOnce();

    const titles = (await t.db.select().from(notifications)).map((row) => row.title);
    expect(titles.sort()).toEqual(['ผู้นัดยกเลิกนัดดูห้อง 20 ธ.ค. 10:00', 'มีนัดดูห้องใหม่ 20 ธ.ค. 10:00']);
    expect(mail.to(ADMIN_EMAIL)).toHaveLength(2);
    const [created, cancelled] = mail.to(BOOKER.contactEmail);
    expect(created?.text).toContain('301, 302');
    expect(created?.text).toContain('/my/bookings#m=');
    // A finished item has no manage link (AC-47).
    expect(cancelled?.text).not.toContain('#m=');
  });

  it('puts the reason in the email of a rejected booking, without a manage link', async () => {
    const booking = await createBooking(t.db, {
      ...BOOKER,
      status: 'REJECTED',
      rejectReason: 'ห้องปิดซ่อม <ด่วน>',
    });
    await record({ type: 'BOOKING_REJECTED', entity: 'booking', entityId: booking.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    await runOnce();
    expect(mail.messages[0]?.text).toContain('ห้องปิดซ่อม <ด่วน>');
    expect(mail.messages[0]?.html).toContain('ห้องปิดซ่อม &lt;ด่วน&gt;');
    expect(await t.db.select().from(manageTokens)).toEqual([]);
  });

  it('does not announce an approval after the booking was cancelled', async () => {
    const booking = await createBooking(t.db, { ...BOOKER, status: 'CANCELLED' });
    await record({ type: 'BOOKING_APPROVED', entity: 'booking', entityId: booking.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 0, skipped: 1 });
    expect(mail.messages).toEqual([]);
  });

  it('skips the admin email when no address is set, and MAIL_CAP_REACHED needs no item', async () => {
    await createAdmin(t.db);
    await record({ type: 'MAIL_CAP_REACHED', entity: 'settings', entityId: null });
    const { runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 1, skipped: 1 });
    expect(await deliveries()).toMatchObject({
      'in-app': { status: 'SENT' },
      'email-admin': { status: 'SKIPPED' },
    });
  });
});

describe('failing email (AC-47, R11)', () => {
  it('retries after 1, 5, 15, 60 and 360 minutes, then fails; in-app and the action are unaffected', async () => {
    await setUpDorm();
    await createAdmin(t.db);
    const booking = await createBooking(t.db, BOOKER);
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    const { mail, logs, runOnce } = createTestNotifications(t.db);
    // Any error, with everything in it that must not be stored.
    mail.failWith(new Error(`550 <${BOOKER.contactEmail}> refused, password hunter2-sentinel`));

    const waits: number[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await runOnce();
      const [row] = await t.db
        .select({
          attempts: notificationDeliveries.attempts,
          minutes: sql<number>`round(extract(epoch FROM next_attempt_at - now()) / 60)::int`,
        })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.channel, 'email-booker'));
      expect(row?.attempts).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) waits.push(row?.minutes ?? 0);
      // Not due yet, so running again sends nothing.
      expect(await runOnce()).toMatchObject({ sent: 0, retried: 0, failed: 0 });
      if (attempt < MAX_ATTEMPTS) await skipBackoff();
    }
    expect(waits).toEqual([1, 5, 15, 60, 360]);

    expect(await deliveries()).toMatchObject({
      'in-app': { status: 'SENT', attempts: 1 },
      'email-admin': { status: 'FAILED' },
      'email-booker': { status: 'FAILED' },
    });
    expect(await t.db.select().from(bookings)).toMatchObject([{ status: 'PENDING' }]);

    const warnings = logs()
      .split('\n')
      .filter((line) => line.includes('"level":40'));
    expect(warnings).toHaveLength(2);
    for (const secret of [...Object.values(BOOKER), 'hunter2-sentinel']) {
      expect(logs()).not.toContain(secret);
      expect(await outboxText()).not.toContain(secret);
    }
  });

  it('sends once it works again', async () => {
    const booking = await createBooking(t.db, BOOKER);
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    mail.failWith(refusedByServer());
    await runOnce();
    mail.failWith(undefined);
    await skipBackoff();
    await runOnce();
    expect(mail.messages).toHaveLength(1);
    expect((await deliveries())['email-booker']).toMatchObject({ status: 'SENT', lastError: null });
  });

  it('records SKIPPED without SMTP, and in-app still works', async () => {
    await setUpDorm();
    await createAdmin(t.db);
    const booking = await createBooking(t.db, BOOKER);
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    const id = await createVerification();
    await requestVerification(id);

    const { runOnce } = createTestNotifications(t.db, { mailer: null });
    expect(await runOnce()).toMatchObject({ sent: 1, skipped: 3, retried: 0 });
    expect((await deliveries())['email-booker']).toMatchObject({
      status: 'SKIPPED',
      lastError: 'SMTP_URL is not set',
    });
    expect(await verification(id)).toMatchObject({ codeHmac: null, sendsCount: 0 });
  });
});

it('reports progress during a long queue, before all is sent', async () => {
  for (let n = 0; n < 12; n += 1) await createOutboxEvent(t.db);
  const sentAt: number[] = [];
  const channel = {
    name: 'in-app',
    audience: 'ADMIN' as const,
    deliver: () => Promise.resolve({ status: 'SENT' as const }),
  };
  const dispatcher = createDispatcher({
    db: t.db,
    channels: [channel],
    log: createLogger({ level: 'silent' }),
  });
  await dispatcher.runOnce({
    onProgress: async () => {
      sentAt.push(
        await t.db.$count(notificationDeliveries, eq(notificationDeliveries.status, 'SENT')),
      );
    },
  });
  expect(sentAt).toEqual([5, 10, 12]);
});

describe('several dispatchers', () => {
  it('two at once never send an email twice', async () => {
    await setUpDorm();
    await createAdmin(t.db);
    for (let i = 0; i < 12; i += 1) {
      const booking = await createBooking(t.db);
      await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    }
    const a = createTestNotifications(t.db);
    const b = createTestNotifications(t.db);
    const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
    a.mail.onSend(slow);
    b.mail.onSend(slow);
    await Promise.all([a.runOnce(), b.runOnce(), a.runOnce(), b.runOnce()]);

    const sent = [...a.mail.messages, ...b.mail.messages];
    expect(sent).toHaveLength(24);
    expect(new Set(sent.map((m) => m.to)).size).toBe(13);
    expect(await t.db.select().from(notifications)).toHaveLength(12);
  });

  it('leaves a delivery alone while it is being sent, and sends it again after a crash', async () => {
    const booking = await createBooking(t.db, BOOKER);
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    const crashed = createTestNotifications(t.db);
    let reached: () => void = () => undefined;
    const sending = new Promise<void>((resolve) => (reached = resolve));
    let release: () => void = () => undefined;
    crashed.mail.onSend(() => {
      reached();
      return new Promise<void>((resolve) => (release = resolve));
    });
    const stuck = crashed.runOnce();
    await sending;

    const other = createTestNotifications(t.db);
    expect(await other.runOnce()).toMatchObject({ sent: 0 });
    // The lease of a process that died runs out.
    await skipBackoff();
    expect(await other.runOnce()).toMatchObject({ sent: 1 });

    release();
    await stuck;
    expect((await deliveries())['email-booker']).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('gives up on a delivery whose last attempt never ended', async () => {
    const booking = await createBooking(t.db, BOOKER);
    await record({ type: 'BOOKING_CREATED', entity: 'booking', entityId: booking.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    mail.failWith(refusedByServer());
    await runOnce();
    await t.db
      .update(notificationDeliveries)
      .set({ attempts: MAX_ATTEMPTS, nextAttemptAt: sql`now() - interval '1 second'` });
    mail.failWith(undefined);
    expect(await runOnce()).toMatchObject({ sent: 0, failed: 1 });
    expect((await deliveries())['email-booker']?.status).toBe('FAILED');
  });
});

describe('verification email (AC-46, R2, R16)', () => {
  it('sends a 6-digit code and a link; the database has only their hashes', async () => {
    const id = await createVerification({ failedAttempts: 5 });
    await requestVerification(id);
    const { mail, logs, runOnce } = createTestNotifications(t.db);
    await runOnce();

    const [email] = mail.to(BOOKER.contactEmail);
    const code = codeIn(email);
    const token = tokenIn(email);
    expect(email?.text).toContain(`${TEST_SITE_URL}/verify#token=${token}`);

    const row = await verification(id);
    expect(row).toMatchObject({
      codeHmac: hashVerificationCode(TEST_HMAC_KEY, id, code),
      linkTokenHash: hashToken(token),
      failedAttempts: 0,
      sendsCount: 1,
    });
    const { rows } = await t.pool.query<{ code: number; link: number }>(
      `SELECT round(extract(epoch FROM code_expires_at - now()) / 60)::int AS code,
              round(extract(epoch FROM link_expires_at - now()) / 3600)::int AS link
       FROM email_verifications`,
    );
    expect(rows).toEqual([{ code: 15, link: 24 }]);

    for (const secret of [code, token, BOOKER.contactEmail]) {
      expect(logs()).not.toContain(secret);
      expect(await outboxText()).not.toContain(secret);
    }
    expect(JSON.stringify({ ...row, email: '' })).not.toContain(token);
  });

  it('a new email replaces the code and the link', async () => {
    const id = await createVerification();
    const { mail, runOnce } = createTestNotifications(t.db);
    await requestVerification(id);
    await runOnce();
    await requestVerification(id);
    await runOnce();

    const [first, second] = mail.messages;
    const row = await verification(id);
    expect(row.codeHmac).toBe(hashVerificationCode(TEST_HMAC_KEY, id, codeIn(second)));
    expect(row.linkTokenHash).toBe(hashToken(tokenIn(second)));
    expect(tokenIn(first)).not.toBe(tokenIn(second));
    expect(row.sendsCount).toBe(2);
  });

  it('keeps the previous code when the server refuses the new email', async () => {
    const id = await createVerification();
    const { mail, runOnce } = createTestNotifications(t.db);
    await requestVerification(id);
    await runOnce();
    await t.db.update(emailVerifications).set({ failedAttempts: 2 });
    const before = await verification(id);

    mail.failWith(refusedByServer());
    await requestVerification(id);
    await runOnce();
    expect({ ...(await verification(id)), updatedAt: null }).toEqual({
      ...before,
      updatedAt: null,
    });
    expect(before.codeHmac).toBe(hashVerificationCode(TEST_HMAC_KEY, id, codeIn(mail.messages[0])));
  });

  it('keeps the new code when the email may have arrived, and the retry replaces it', async () => {
    const id = await createVerification();
    const { mail, runOnce } = createTestNotifications(t.db);
    let maybeArrived = '';
    mail.onSend((message) => void (maybeArrived = codeIn(message)));
    mail.failWith(connectionLost());
    await requestVerification(id);
    await runOnce();
    expect((await verification(id)).codeHmac).toBe(
      hashVerificationCode(TEST_HMAC_KEY, id, maybeArrived),
    );

    mail.failWith(undefined);
    await skipBackoff();
    await runOnce();
    expect(mail.messages).toHaveLength(1);
    expect((await verification(id)).codeHmac).toBe(
      hashVerificationCode(TEST_HMAC_KEY, id, codeIn(mail.messages[0])),
    );
  });

  it('drops the retry of an older request once a newer one exists', async () => {
    const id = await createVerification();
    const { mail, runOnce } = createTestNotifications(t.db);
    mail.failWith(refusedByServer());
    await requestVerification(id);
    await runOnce();
    mail.failWith(undefined);
    await requestVerification(id);
    await runOnce();
    await skipBackoff();
    expect(await runOnce()).toMatchObject({ sent: 0, skipped: 1 });
    expect(mail.messages).toHaveLength(1);
  });

  it('sends nothing for a decoy, whose row changes like a real one', async () => {
    const id = await createVerification({ purpose: 'LOOKUP', isDecoy: true });
    await requestVerification(id);
    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 0, skipped: 1 });
    expect(mail.messages).toEqual([]);
    const row = await verification(id);
    expect(row.sendsCount).toBe(1);
    for (const field of ['codeHmac', 'codeExpiresAt', 'linkTokenHash', 'lastSentAt'] as const) {
      expect(row[field]).not.toBeNull();
    }
  });

  it('sends nothing once the request is confirmed or deleted', async () => {
    const id = await createVerification({ verifiedAt: new Date(), consumedAt: new Date() });
    await requestVerification(id);
    await requestVerification('00000000-0000-4000-8000-000000000000');
    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 0, skipped: 2 });
    expect(mail.messages).toEqual([]);
  });
});

describe('password emails', () => {
  it.each([
    ['RESIDENT_ACCOUNT_READY', 'SET', '/set-password#token=', 72 * 60],
    ['PASSWORD_RESET_REQUESTED', 'RESET', '/reset-password#token=', 30],
  ] as const)('%s creates a %s token', async (type, purpose, path, minutes) => {
    const user = await createUser(t.db);
    await record({ type, entity: 'user', entityId: user.id });
    const { mail, logs, runOnce } = createTestNotifications(t.db);
    await runOnce();

    const [email] = mail.to(user.email);
    expect(email?.text).toContain(`${TEST_SITE_URL}${path}`);
    const token = tokenIn(email);
    const [row] = await t.db.select().from(passwordTokens);
    expect(row).toMatchObject({
      userId: user.id,
      purpose,
      tokenHash: hashToken(token),
      usedAt: null,
    });
    const lifetime = ((row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0)) / 60_000;
    expect(lifetime).toBe(minutes);
    expect(logs() + (await outboxText())).not.toContain(token);
  });

  it('goes to the new address when the email changes at this moment', async () => {
    const user = await createUser(t.db);
    const admin = await createAdmin(t.db);
    await record({ type: 'PASSWORD_RESET_REQUESTED', entity: 'user', entityId: user.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    const changing = await holdOpen(t.db, (tx) =>
      createUsersService({ db: tx, hmacKey: TEST_HMAC_KEY }).update(
        { id: admin.id } as SessionUser,
        user.id,
        { email: 'moved@example.test' },
      ),
    );
    const sending = runOnce();
    await untilBlockedBy(t.pool, changing.tx);
    await changing.commit();
    await sending;
    expect(mail.to(user.email)).toEqual([]);
    const tokenHash = hashToken(tokenIn(mail.to('moved@example.test')[0]));
    expect(await t.db.select().from(passwordTokens)).toMatchObject([{ tokenHash, usedAt: null }]);
  });

  it('the link of an email that is on its way ends when the address changes', async () => {
    const user = await createUser(t.db);
    const admin = await createAdmin(t.db);
    await record({ type: 'PASSWORD_RESET_REQUESTED', entity: 'user', entityId: user.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    // Nothing is locked while the email is being sent.
    mail.onSend(async () => {
      await createUsersService({ db: t.db, hmacKey: TEST_HMAC_KEY }).update(
        { id: admin.id } as SessionUser,
        user.id,
        { email: 'moved@example.test' },
      );
    });
    await runOnce();
    expect(mail.to(user.email)).toHaveLength(1);
    expect(await t.db.select().from(passwordTokens)).toMatchObject([{ usedAt: expect.any(Date) }]);
  });

  it('sends nothing to a closed account', async () => {
    const user = await createUser(t.db, { isActive: false });
    await record({ type: 'PASSWORD_RESET_REQUESTED', entity: 'user', entityId: user.id });
    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 0, skipped: 1 });
    expect(mail.messages).toEqual([]);
    expect(await t.db.select().from(passwordTokens)).toEqual([]);
  });
});

describe('clock changes', () => {
  it('sends a new delivery at once although the clock was set back after it was created', async () => {
    const id = await createVerification();
    await requestVerification(id);
    const [event] = await t.db.select({ id: outboxEvents.id }).from(outboxEvents);
    await t.db.insert(notificationDeliveries).values({
      eventId: event!.id,
      channel: 'email-verification',
      nextAttemptAt: sql`now() + interval '1 minute'`,
    });
    const { mail, runOnce } = createTestNotifications(t.db);
    expect(await runOnce()).toMatchObject({ sent: 1 });
    expect(mail.messages).toHaveLength(1);
  });
});

describe('outbox loop', () => {
  let loop: OutboxLoop | undefined;
  afterEach(async () => {
    await loop?.stop();
    loop = undefined;
  });

  const log = createLogger({ level: 'silent' });
  const listeners = () =>
    t.pool
      .query(
        "SELECT 1 FROM pg_stat_activity WHERE query LIKE 'LISTEN %' AND datname = current_database()",
      )
      .then(({ rowCount }) => rowCount);

  function startLoop(pollMs: number) {
    const cycles = vi.fn();
    const dispatcher = createDispatcher({ db: t.db, channels: [], log });
    loop = createOutboxLoop({ databaseUrl: t.url, dispatcher, log, pollMs, onCycle: cycles });
    loop.start();
    return cycles;
  }
  const processed = async () => {
    const [row] = await t.db.select().from(outboxEvents);
    return row?.processedAt ?? null;
  };

  it('wakes up within a second of NOTIFY, long before the next poll', async () => {
    const cycles = startLoop(60_000);
    await vi.waitFor(() => expect(cycles).toHaveBeenCalled());
    await record({ type: 'MAIL_CAP_REACHED', entity: 'settings', entityId: null });
    await vi.waitFor(async () => expect(await processed()).not.toBeNull(), { timeout: 1000 });
  });

  it('polls when no NOTIFY arrives', async () => {
    const cycles = startLoop(100);
    await vi.waitFor(() => expect(cycles).toHaveBeenCalled());
    await t.db.insert(outboxEvents).values({ type: 'MAIL_CAP_REACHED', entity: 'settings' });
    await vi.waitFor(async () => expect(await processed()).not.toBeNull(), { timeout: 2000 });
  });

  it('listens again after its connection is lost', async () => {
    startLoop(100);
    await vi.waitFor(async () => expect(await listeners()).toBe(1));
    await t.pool.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN %' AND datname = current_database()",
    );
    await vi.waitFor(async () => expect(await listeners()).toBe(1), { timeout: 5000 });
  });

  it('stops cleanly: no more runs and no connection left', async () => {
    const cycles = startLoop(50);
    await vi.waitFor(() =>
      expect(cycles).toHaveBeenCalledWith(expect.objectContaining({ ok: true })),
    );
    await loop?.stop();
    const count = cycles.mock.calls.length;
    await vi.waitFor(async () => expect(await listeners()).toBe(0));
    await record({ type: 'MAIL_CAP_REACHED', entity: 'settings', entityId: null });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(cycles).toHaveBeenCalledTimes(count);
    expect(await processed()).toBeNull();
  });
});
