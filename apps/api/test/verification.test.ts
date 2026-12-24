import { eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import {
  bookerSessions,
  bookings,
  emailVerifications,
  outboxEvents,
  rateEvents,
  settings,
} from '../src/db/schema';
import { DomainError } from '../src/http/errors';
import { refused, type VerificationHandler } from '../src/modules/verification/handlers';
import { hashToken } from '../src/security/tokens';
import { useTestDb } from './db';
import { createBooking, createFile, createRoom } from './factories';
import {
  ageLastRequest,
  BOOKER_EMAIL,
  createTestVerification,
  newIp,
  verificationRow,
  wrong,
} from './verification-client';

const t = useTestDb();

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const created = () =>
  vi.fn<VerificationHandler>(() =>
    Promise.resolve({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID }),
  );

async function errorOf(action: Promise<unknown>): Promise<DomainError> {
  const error = await action.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof DomainError)) {
    throw error instanceof Error ? error : new Error('expected a DomainError');
  }
  return error;
}
const codeOf = async (action: Promise<unknown>) => (await errorOf(action)).code;

describe('AC-46: a request and its code', () => {
  it('stores hashes only, and nothing is done before the email is proven', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { id, requested, code, token } = await v.requestAndRead();
    expect(requested).toEqual({
      verificationId: id,
      maskedEmail: 'pi***@example.test',
      resendAvailableAt: expect.any(String),
    });
    const row = await verificationRow(t.db, id);
    expect(Date.parse(requested.resendAvailableAt) - row.createdAt.getTime()).toBe(60_000);
    expect(row).toMatchObject({ purpose: 'BOOKING', email: BOOKER_EMAIL, consumedAt: null });
    expect(row.linkTokenHash).toBe(hashToken(token));
    const { rows } = await t.db.execute(
      sql`SELECT code_hmac, link_token_hash FROM email_verifications`,
    );
    expect(JSON.stringify(rows)).not.toContain(`"${code}"`);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(handler).not.toHaveBeenCalled();
    expect(await v.service.status(id)).toEqual({ status: 'PENDING' });
  });

  it('the right code runs the handler once with what was stored, and opens an EMAIL session', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { id, code } = await v.requestAndRead();
    const before = await verificationRow(t.db, id);
    const { result, session } = await v.service.confirmCode(id, code);

    expect(result).toEqual({ outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[1]).toEqual({
      verificationId: id,
      email: BOOKER_EMAIL,
      payload: { name: 'ชื่อ-SENTINEL' },
      depositSlipFileId: null,
      requestedAt: before.createdAt,
      verifiedAt: expect.any(Date),
    });
    expect(session?.scope).toBe('EMAIL');
    expect(await t.db.select().from(bookerSessions)).toMatchObject([
      { id: hashToken(session?.token ?? ''), email: BOOKER_EMAIL, scope: 'EMAIL' },
    ]);
    expect(await verificationRow(t.db, id)).toMatchObject({
      payload: null,
      outcome: 'BOOKING_CREATED',
      consumedAt: expect.any(Date),
      verifiedAt: expect.any(Date),
    });
    expect(await v.service.status(id)).toEqual({ status: 'VERIFIED', outcome: 'BOOKING_CREATED' });

    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_EXPIRED');
    expect(await codeOf(v.service.resend(id))).toBe('LINK_EXPIRED');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('minute 16 is too late, minute 14 is not', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id, code } = await v.requestAndRead();
    const sentAgo = (minutes: number) =>
      t.db.update(emailVerifications).set({
        codeExpiresAt: sql`now() + make_interval(mins => ${15 - minutes})`,
      });
    await sentAgo(16);
    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_EXPIRED');
    expect((await verificationRow(t.db, id)).failedAttempts).toBe(0);
    await sentAgo(14);
    expect((await v.service.confirmCode(id, code)).result.outcome).toBe('BOOKING_CREATED');
  });

  it('5 wrong codes lock it, for the right code too, until a new code arrives', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id, code } = await v.requestAndRead();
    for (const left of [4, 3, 2, 1]) {
      const error = await errorOf(v.service.confirmCode(id, wrong(code)));
      expect(error.code).toBe('CODE_INVALID');
      expect(error.message).toContain(`${left} ครั้ง`);
    }
    expect(await codeOf(v.service.confirmCode(id, wrong(code)))).toBe('CODE_LOCKED');
    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_LOCKED');

    await ageLastRequest(t.db, id, 61);
    await v.service.resend(id);
    // The email channel unlocks it when it stores the new code, not the request.
    expect((await verificationRow(t.db, id)).failedAttempts).toBe(5);
    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_LOCKED');
    const next = await v.readMail();
    if (next.code !== code) {
      expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_INVALID');
    }
    expect((await v.service.confirmCode(id, next.code)).result.outcome).toBe('BOOKING_CREATED');
  });

  it('counts guesses made before the email was sent, and answers them the same way', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { verificationId: id } = await v.request();
    for (let i = 0; i < 4; i += 1) {
      expect(await codeOf(v.service.confirmCode(id, '123456'))).toBe('CODE_INVALID');
    }
    expect(await codeOf(v.service.confirmCode(id, '123456'))).toBe('CODE_LOCKED');
    const { code } = await v.readMail();
    expect((await v.service.confirmCode(id, code)).result.outcome).toBe('BOOKING_CREATED');
  });

  it('an unknown request is 404 everywhere', async () => {
    const { service } = createTestVerification(t.db);
    expect(await codeOf(service.confirmCode(BOOKING_ID, '123456'))).toBe('NOT_FOUND');
    expect(await codeOf(service.resend(BOOKING_ID))).toBe('NOT_FOUND');
    expect(await codeOf(service.status(BOOKING_ID))).toBe('NOT_FOUND');
    expect(await codeOf(service.confirmLink('A'.repeat(43)))).toBe('NOT_FOUND');
    expect(await codeOf(service.confirmLink('nonsense'))).toBe('NOT_FOUND');
  });

  it('refuses a request that nothing could complete', async () => {
    const v = createTestVerification(t.db);
    await expect(v.request()).rejects.toThrow('no handler for BOOKING');
    expect(await t.db.$count(emailVerifications)).toBe(0);
  });
});

describe('wrong codes of one email, over all its requests', () => {
  const WRONG_CODES_PER_DAY = 20;
  /** Uses up the tries of new requests until this many codes of the email were wrong. */
  async function guess(v: ReturnType<typeof createTestVerification>, email: string, times: number) {
    for (let n = 0; n < times; n += 5) {
      const { verificationId: id } = await v.request(email);
      for (let i = 0; i < Math.min(5, times - n); i += 1) {
        await errorOf(v.service.confirmCode(id, '123456')); // before the email: never right
      }
    }
    await v.notifications.runOnce(); // so that the next email is the last one
  }
  const manyRequests = () => t.db.update(settings).set({ bookingRequestsPerDay: 20 });

  it('after 20 in 24 hours codes are refused, the right one too, and the link still works', async () => {
    await manyRequests();
    const v = createTestVerification(t.db, { BOOKING: created() });
    await guess(v, BOOKER_EMAIL, WRONG_CODES_PER_DAY);
    const { id, code, token } = await v.requestAndRead();
    const refusal = await errorOf(v.service.confirmCode(id, code));
    expect(refusal.code).toBe('CODE_LOCKED');
    // Not just the latest email: that can be of a request by somebody else.
    expect(refusal.message).toContain('ลิงก์ในอีเมลฉบับล่าสุดของคำขอนี้');
    expect((await verificationRow(t.db, id)).failedAttempts).toBe(0);

    const other = await v.requestAndRead('other@example.test');
    expect((await v.service.confirmCode(other.id, other.code)).result.outcome).toBe(
      'BOOKING_CREATED',
    );
    expect((await v.service.confirmLink(token)).result.outcome).toBe('BOOKING_CREATED');
  });

  it('a right code does not count, and wrong ones are forgotten after 24 hours', async () => {
    await manyRequests();
    const v = createTestVerification(t.db, { BOOKING: created() });
    await guess(v, BOOKER_EMAIL, WRONG_CODES_PER_DAY - 1);
    for (let n = 0; n < 2; n += 1) {
      const { id, code } = await v.requestAndRead();
      expect((await v.service.confirmCode(id, code)).result.outcome).toBe('BOOKING_CREATED');
    }
    await guess(v, BOOKER_EMAIL, 1);
    const { id, code } = await v.requestAndRead();
    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_LOCKED');
    await t.db.update(rateEvents).set({ createdAt: sql`now() - interval '25 hours'` });
    expect((await v.service.confirmCode(id, code)).result.outcome).toBe('BOOKING_CREATED');
  });

  it('parallel guesses with several requests cannot slip past the limit together', async () => {
    await manyRequests();
    const v = createTestVerification(t.db, { BOOKING: created() });
    await guess(v, BOOKER_EMAIL, WRONG_CODES_PER_DAY - 2);
    const ids = [];
    for (let n = 0; n < 4; n += 1) ids.push((await v.request()).verificationId);
    const codes = await Promise.all(ids.map((id) => codeOf(v.service.confirmCode(id, '123456'))));
    expect(codes.sort()).toEqual(['CODE_INVALID', 'CODE_INVALID', 'CODE_LOCKED', 'CODE_LOCKED']);
  });

  it('R16: a decoy gets the same answers as an email with bookings', async () => {
    await createBooking(t.db, { contactEmail: 'known@example.test' });
    const v = createTestVerification(t.db);
    const story = async (email: string) => {
      const answers: string[] = [];
      for (let n = 0; n < 5; n += 1) {
        const { verificationId: id } = await v.service.createRequest({
          purpose: 'LOOKUP',
          email,
          ip: newIp(),
        });
        for (let i = 0; i < 5; i += 1) {
          const { code, message } = await errorOf(v.service.confirmCode(id, '123456'));
          answers.push(`${code} ${message}`);
        }
      }
      return answers;
    };
    const known = await story('known@example.test');
    expect(await story('nobody@example.test')).toEqual(known);
    expect(known[20]).toMatch(/^CODE_LOCKED .*ลิงก์/);
  });
});

describe('AC-46: the link', () => {
  it('works once, also after the code is locked, and ends the code', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { id, code, token } = await v.requestAndRead();
    for (let i = 0; i < 5; i += 1) await errorOf(v.service.confirmCode(id, wrong(code)));
    const { result, session } = await v.service.confirmLink(token);
    expect(result.outcome).toBe('BOOKING_CREATED');
    expect(session?.scope).toBe('EMAIL');
    expect(await codeOf(v.service.confirmLink(token))).toBe('LINK_EXPIRED');
    expect(await codeOf(v.service.confirmCode(id, code))).toBe('CODE_EXPIRED');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('hour 25 is too late', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { token } = await v.requestAndRead();
    await t.db.update(emailVerifications).set({ linkExpiresAt: sql`now() - interval '1 hour'` });
    expect(await codeOf(v.service.confirmLink(token))).toBe('LINK_EXPIRED');
    expect(handler).not.toHaveBeenCalled();
  });

  it('only the link of the last email works', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id, token } = await v.requestAndRead();
    await ageLastRequest(t.db, id, 61);
    await v.service.resend(id);
    const next = await v.readMail();
    expect(await codeOf(v.service.confirmLink(token))).toBe('NOT_FOUND');
    expect((await v.service.confirmLink(next.token)).result.outcome).toBe('BOOKING_CREATED');
  });
});

describe('asking for a new code', () => {
  it('waits 60 seconds from the request, however late the email was', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id } = await v.requestAndRead();
    await t.db.update(emailVerifications).set({ lastSentAt: sql`now() - interval '1 hour'` });
    const tooSoon = await errorOf(v.service.resend(id));
    expect(tooSoon.code).toBe('RATE_LIMITED');
    expect(tooSoon.retryAfter).toBeGreaterThan(30);
    expect(tooSoon.retryAfter).toBeLessThanOrEqual(60);

    await ageLastRequest(t.db, id, 61);
    await t.db.update(emailVerifications).set({ lastSentAt: sql`now()` });
    const again = await v.service.resend(id);
    expect(again).toMatchObject({ verificationId: id, maskedEmail: 'pi***@example.test' });
    expect(Date.parse(again.resendAvailableAt)).toBeGreaterThan(Date.now() + 30_000);
    expect(await codeOf(v.service.resend(id))).toBe('RATE_LIMITED');
  });

  it('5 times in 24 hours per email, over all its requests; the first email is not counted', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const ids = [await v.request(), await v.request()].map((r) => r.verificationId);
    for (let i = 0; i < 5; i += 1) {
      const id = ids[i % 2] ?? '';
      await ageLastRequest(t.db, id, 61);
      await v.service.resend(id);
    }
    const [id = ''] = ids;
    await ageLastRequest(t.db, id, 61);
    const sixth = await errorOf(v.service.resend(id));
    expect(sixth.code).toBe('RATE_LIMITED');
    expect(sixth.retryAfter).toBeGreaterThan(23 * 3600);

    const other = await v.request('other@example.test');
    await ageLastRequest(t.db, other.verificationId, 61);
    await v.service.resend(other.verificationId);

    await t.db.update(rateEvents).set({ createdAt: sql`now() - interval '25 hours'` });
    await v.service.resend(id);
  });

  it('two at the same time send one email', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { verificationId: id } = await v.request();
    await ageLastRequest(t.db, id, 61);
    const results = await Promise.allSettled([v.service.resend(id), v.service.resend(id)]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await t.db.$count(outboxEvents)).toBe(2);
  });

  it('is over once the request is due for deletion', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id } = await v.requestAndRead();
    await ageLastRequest(t.db, id, 25 * 3600);
    await t.db.update(emailVerifications).set({ createdAt: sql`now() - interval '25 hours'` });
    await v.service.resend(id); // the link of the last email still works
    await ageLastRequest(t.db, id, 25 * 3600);
    await t.db.update(emailVerifications).set({ linkExpiresAt: sql`now() - interval '1 minute'` });
    expect(await codeOf(v.service.resend(id))).toBe('LINK_EXPIRED');
  });
});

describe('at the same time', () => {
  it('right codes and links run the handler once and open one session', async () => {
    for (let round = 0; round < 5; round += 1) {
      const handler = vi.fn<VerificationHandler>(async (tx) => {
        await tx.execute(sql`SELECT pg_sleep(0.05)`);
        return { outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID };
      });
      const v = createTestVerification(t.db, { BOOKING: handler });
      const email = `round${round}@example.test`;
      const { id, code, token } = await v.requestAndRead(email);
      const results = await Promise.allSettled([
        v.service.confirmCode(id, code),
        v.service.confirmLink(token),
        v.service.confirmCode(id, code),
        v.service.confirmLink(token),
      ]);
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(await t.db.$count(bookerSessions, eq(bookerSessions.email, email))).toBe(1);
    }
  });

  it('20 guesses get 5 tries', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() });
    const { id, code } = await v.requestAndRead();
    const codes = await Promise.all(
      Array.from({ length: 20 }, () => codeOf(v.service.confirmCode(id, wrong(code)))),
    );
    expect(codes.filter((result) => result === 'CODE_INVALID')).toHaveLength(4);
    expect(codes.filter((result) => result === 'CODE_LOCKED')).toHaveLength(16);
    expect((await verificationRow(t.db, id)).failedAttempts).toBe(5);
  });

  it('a confirmation and the email of a resend: confirmed once, and no newer code revives it', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { id, code } = await v.requestAndRead();
    await ageLastRequest(t.db, id, 61);
    const [confirmed] = await Promise.allSettled([
      v.service.confirmCode(id, code),
      v.service.resend(id).then(() => v.notifications.runOnce()),
    ]);
    await v.notifications.runOnce();
    if (confirmed.status === 'rejected') {
      await v.service.confirmCode(id, (await v.readMail()).code);
    }
    expect(handler).toHaveBeenCalledTimes(1);
    const last = await v.readMail();
    expect(await codeOf(v.service.confirmCode(id, last.code))).toBe('CODE_EXPIRED');
    expect(await codeOf(v.service.confirmLink(last.token))).toMatch(/LINK_EXPIRED|NOT_FOUND/);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('what a handler may do', () => {
  const run = async (handler: VerificationHandler) => {
    const v = createTestVerification(t.db, { BOOKING: handler });
    const request = await v.requestAndRead();
    return { v, ...request, confirm: () => v.service.confirmCode(request.id, request.code) };
  };

  it.each([
    'ROOM_NOT_AVAILABLE',
    'ACTIVE_BOOKING_EXISTS',
    'BOOKING_COOLDOWN',
    'ACTIVE_VISIT_EXISTS',
    'SLOT_FULL',
    'DEPOSIT_SLIP_REQUIRED',
    'VALIDATION',
  ] as const)(
    'throwing %s undoes its own work, uses up the request and keeps the proof: a session',
    async (outcome) => {
      const { v, id, confirm } = await run(async (tx) => {
        await createBooking(tx);
        throw new DomainError(outcome, 'เหตุผล', { retryAfter: 90 });
      });
      const { result, session } = await confirm();
      expect(result).toEqual({ outcome, message: 'เหตุผล', retryAfter: 90 });
      expect(session?.scope).toBe('EMAIL');
      expect(await t.db.$count(bookings)).toBe(0);
      expect(await verificationRow(t.db, id)).toMatchObject({ payload: null, outcome });
      expect((await verificationRow(t.db, id)).consumedAt).not.toBeNull();
      expect(await codeOf(confirm())).toBe('CODE_EXPIRED');
      const isAboutTheContact = !['ROOM_NOT_AVAILABLE', 'SLOT_FULL'].includes(outcome);
      expect(await v.service.status(id)).toEqual({
        status: 'VERIFIED',
        outcome: isAboutTheContact ? 'NOT_COMPLETED' : outcome,
      });
    },
  );

  it('CONTACT_BLOCKED never opens a session, and status does not name it', async () => {
    const { v, id, confirm } = await run(() =>
      Promise.reject(new DomainError('CONTACT_BLOCKED', 'กรุณาติดต่อหอพัก')),
    );
    expect(await confirm()).toEqual({
      result: { outcome: 'CONTACT_BLOCKED', message: 'กรุณาติดต่อหอพัก' },
      session: null,
    });
    expect(await t.db.$count(bookerSessions)).toBe(0);
    expect(await v.service.status(id)).toEqual({ status: 'VERIFIED', outcome: 'NOT_COMPLETED' });
    expect((await verificationRow(t.db, id)).payload).toBeNull();
  });

  it('can add details to a refusal after undoing its work', async () => {
    const { confirm } = await run(async (tx) => {
      try {
        return await tx.transaction(async (work) => {
          // A database error ends the inner transaction only.
          const { roomId } = await createBooking(work);
          await createBooking(work, { roomId }).catch((cause: unknown) => {
            throw new DomainError('ROOM_NOT_AVAILABLE', 'ห้องนี้เพิ่งถูกจอง', { cause });
          });
          return { outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID };
        });
      } catch (error) {
        await tx.execute(sql`SELECT 1`);
        return refused(error, { alternatives: [] });
      }
    });
    expect((await confirm()).result).toEqual({
      outcome: 'ROOM_NOT_AVAILABLE',
      message: 'ห้องนี้เพิ่งถูกจอง',
      alternatives: [],
    });
    expect(await t.db.$count(bookings)).toBe(0);
  });

  it('an unexpected error changes nothing: the same code works again, and old guesses still count', async () => {
    let broken = true;
    const { v, id, code, confirm } = await run(async (tx) => {
      const booking = await createBooking(tx);
      if (broken) throw new Error('boom');
      return { outcome: 'BOOKING_CREATED', bookingId: booking.id };
    });
    await errorOf(v.service.confirmCode(id, wrong(code)));
    await expect(confirm()).rejects.toThrow('boom');
    expect(await t.db.$count(bookings)).toBe(0);
    expect(await t.db.$count(bookerSessions)).toBe(0);
    expect(await verificationRow(t.db, id)).toMatchObject({
      consumedAt: null,
      failedAttempts: 1,
      payload: { name: 'ชื่อ-SENTINEL' },
    });
    broken = false;
    expect((await confirm()).result.outcome).toBe('BOOKING_CREATED');
    expect(await t.db.$count(bookings)).toBe(1);
  });

  it('treats any other DomainError as unexpected', async () => {
    const { id, confirm } = await run(() =>
      Promise.reject(new DomainError('NOT_FOUND', 'ไม่พบข้อมูล')),
    );
    expect(await codeOf(confirm())).toBe('NOT_FOUND');
    expect((await verificationRow(t.db, id)).consumedAt).toBeNull();
  });

  it('can lock a room after the request, while others who hold only the room finish', async () => {
    const room = await createRoom(t.db);
    const { confirm } = await run(async (tx) => {
      await tx.execute(sql`SELECT id FROM rooms WHERE id = ${room.id} FOR UPDATE`);
      return { outcome: 'BOOKING_CREATED', bookingId: BOOKING_ID };
    });
    const other = t.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM rooms WHERE id = ${room.id} FOR UPDATE`);
      await tx.execute(sql`SELECT pg_sleep(0.1)`);
    });
    const [confirmed] = await Promise.all([confirm(), other]);
    expect(confirmed.result.outcome).toBe('BOOKING_CREATED');
  });

  it('gets the slip; afterwards the request no longer holds on to the file', async () => {
    const handler = created();
    const v = createTestVerification(t.db, { BOOKING: handler });
    const file = await createFile(t.db, { kind: 'DEPOSIT_SLIP' });
    const { verificationId: id } = await v.service.createRequest({
      purpose: 'BOOKING',
      email: BOOKER_EMAIL,
      ip: newIp(),
      payload: {},
      depositSlipFileId: file.id,
    });
    await v.service.confirmCode(id, (await v.readMail()).code);
    expect(handler.mock.calls[0]?.[1].depositSlipFileId).toBe(file.id);
    expect((await verificationRow(t.db, id)).depositSlipFileId).toBeNull();
  });
});

describe('AC-51: requests per day', () => {
  it('the 4th of one email in 24 hours is refused, and so is the 4th from one address', async () => {
    const v = createTestVerification(t.db, { BOOKING: created(), VISIT: created() });
    for (let i = 0; i < 3; i += 1) await v.request();
    const byEmail = await errorOf(v.request());
    expect(byEmail.code).toBe('RATE_LIMITED');
    expect(byEmail.retryAfter).toBeGreaterThan(23 * 3600);

    const ip = newIp();
    for (let i = 0; i < 3; i += 1) await v.request(`b${i}@example.test`, ip);
    expect(await codeOf(v.request('b3@example.test', ip))).toBe('RATE_LIMITED');
    // Visits are counted apart (G22).
    const visit = { purpose: 'VISIT', email: BOOKER_EMAIL, ip, payload: {} } as const;
    await v.service.createRequest(visit);

    expect(await t.db.$count(emailVerifications)).toBe(7);
    expect(await t.db.$count(outboxEvents)).toBe(7);
  });

  it('follows the setting of the dorm', async () => {
    await t.db.update(settings).set({ bookingRequestsPerDay: 1 });
    const v = createTestVerification(t.db, { BOOKING: created() });
    await v.request();
    expect(await codeOf(v.request())).toBe('RATE_LIMITED');
  });
});

describe('R17: MAIL_HOURLY_CAP', () => {
  const capEvents = () => t.db.$count(outboxEvents, eq(outboxEvents.type, 'MAIL_CAP_REACHED'));

  it('refuses above the cap, leaves nothing behind, and tells the admin once an hour', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() }, { mailHourlyCap: 3 });
    const { verificationId: id } = await v.request('a0@example.test');
    for (const n of [1, 2]) await v.request(`a${n}@example.test`);
    const counted = await t.db.$count(rateEvents);

    const error = await errorOf(v.request('a3@example.test'));
    expect(error).toMatchObject({ code: 'RATE_LIMITED', message: 'ระบบไม่ว่าง กรุณาลองใหม่' });
    expect(error.retryAfter).toBeGreaterThan(0);
    await ageLastRequest(t.db, id, 61);
    expect((await errorOf(v.service.resend(id))).message).toBe('ระบบไม่ว่าง กรุณาลองใหม่');

    expect(await t.db.$count(emailVerifications)).toBe(3);
    expect(await t.db.$count(rateEvents)).toBe(counted);
    expect(await capEvents()).toBe(1);

    await t.db
      .update(outboxEvents)
      .set({ createdAt: sql`now() - interval '61 minutes'` })
      .where(eq(outboxEvents.type, 'MAIL_CAP_REACHED'));
    await errorOf(v.request('a4@example.test'));
    expect(await capEvents()).toBe(2);

    await t.db.update(rateEvents).set({ createdAt: sql`now() - interval '61 minutes'` });
    await v.request('a5@example.test');
  });

  it('holds when many ask at once, with one notice', async () => {
    const v = createTestVerification(t.db, { BOOKING: created() }, { mailHourlyCap: 4 });
    const results = await Promise.allSettled(
      Array.from({ length: 16 }, (_, n) => v.request(`many${n}@example.test`)),
    );
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(4);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({ code: 'RATE_LIMITED' });
      }
    }
    expect(await t.db.$count(emailVerifications)).toBe(4);
    expect(await capEvents()).toBe(1);
  });

  it('does not count the test email of the settings', async () => {
    await t.db
      .insert(rateEvents)
      .values(
        Array.from({ length: 5 }, () => ({ kind: 'CODE_SENT' as const, keyHmac: 'a'.repeat(64) })),
      );
    const v = createTestVerification(t.db, { BOOKING: created() }, { mailHourlyCap: 1 });
    await v.request();
  });
});
