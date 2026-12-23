import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { auditLogs, blocklistEntries } from '../src/db/schema';
import { DomainError } from '../src/http/errors';
import { blockContact, unblockContact } from '../src/modules/contacts/blocklist.service';
import { contactHistory } from '../src/modules/contacts/history';
import { assertNoCooldown, assertNotBlocked } from '../src/modules/contacts/policy';
import type { VerificationHandler } from '../src/modules/verification/handlers';
import { useTestDb } from './db';
import { createAdmin, createBooking, createVisit } from './factories';
import { BOOKER_EMAIL, createTestVerification } from './verification-client';

const t = useTestDb();
const CONTACT = { email: BOOKER_EMAIL, phone: '0891234567' };
let adminId: string;
beforeEach(async () => {
  adminId = (await createAdmin(t.db)).id;
});

async function outcomeOf(action: Promise<unknown>) {
  try {
    await action;
    return 'ok';
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
}
const block = (kind: 'EMAIL' | 'PHONE', value: string) =>
  blockContact(t.db, adminId, { kind, value, reason: 'จองแล้วไม่มา' });

describe('AC-53: the blocklist', () => {
  it.each([
    ['EMAIL', ' PII-Sentinel@Example.test '],
    ['PHONE', '089-123 4567'],
  ] as const)(
    'blocks an %s in whatever form it was typed, until unblocked',
    async (kind, typed) => {
      expect(await outcomeOf(assertNotBlocked(t.db, CONTACT))).toBe('ok');
      const { entry } = await block(kind, typed);
      await expect(assertNotBlocked(t.db, CONTACT)).rejects.toMatchObject({
        code: 'CONTACT_BLOCKED',
        message: 'กรุณาติดต่อหอพัก',
      });
      const stranger = { email: 'other@example.test', phone: '0800000000' };
      expect(await outcomeOf(assertNotBlocked(t.db, stranger))).toBe('ok');

      await unblockContact(t.db, adminId, entry.id, 'เข้าใจผิด');
      expect(await outcomeOf(assertNotBlocked(t.db, CONTACT))).toBe('ok');
      await block(kind, typed);
      expect(await outcomeOf(assertNotBlocked(t.db, CONTACT))).toBe('CONTACT_BLOCKED');
      expect(await t.db.$count(blocklistEntries)).toBe(2);
    },
  );

  it('is seen only after the email is proven, and gives no session', async () => {
    const handler: VerificationHandler = async (tx, { email }) => {
      await assertNotBlocked(tx, { email, phone: CONTACT.phone });
      return { outcome: 'BOOKING_CREATED', bookingId: adminId };
    };
    await block('PHONE', CONTACT.phone);
    const v = createTestVerification(t.db, { BOOKING: handler });
    const { id, code } = await v.requestAndRead();
    expect(await v.service.confirmCode(id, code)).toEqual({
      result: { outcome: 'CONTACT_BLOCKED', message: 'กรุณาติดต่อหอพัก' },
      session: null,
    });
  });

  it('keeps who, when and why, and an audit row without the contact', async () => {
    const { entry } = await block('EMAIL', CONTACT.email);
    await unblockContact(t.db, adminId, entry.id, 'เข้าใจผิด');
    expect(await t.db.select().from(blocklistEntries)).toMatchObject([
      {
        reason: 'จองแล้วไม่มา',
        createdBy: adminId,
        removedBy: adminId,
        removeReason: 'เข้าใจผิด',
        removedAt: expect.any(Date),
      },
    ]);
    const audits = await t.db.select().from(auditLogs);
    expect(audits.map(({ action, entityId }) => [action, entityId])).toEqual([
      ['CONTACT_BLOCKED', entry.id],
      ['CONTACT_UNBLOCKED', entry.id],
    ]);
    expect(JSON.stringify(audits)).not.toMatch(/sentinel|จองแล้ว|เข้าใจผิด/);
  });

  it('blocking twice, also at once, keeps the first entry', async () => {
    const results = await Promise.all([1, 2, 3].map(() => block('PHONE', CONTACT.phone)));
    expect(results.filter(({ created }) => created)).toHaveLength(1);
    expect(new Set(results.map(({ entry }) => entry.id)).size).toBe(1);
    expect(await t.db.$count(auditLogs)).toBe(1);
  });

  it('refuses a value that is no contact, an unknown entry and one that is over', async () => {
    expect(await outcomeOf(block('EMAIL', 'x'))).toBe('VALIDATION');
    expect(await outcomeOf(block('PHONE', '+66891234567'))).toBe('VALIDATION');
    expect(await outcomeOf(unblockContact(t.db, adminId, adminId, 'ก'))).toBe('NOT_FOUND');
    const { entry } = await block('EMAIL', CONTACT.email);
    const both = await Promise.all(
      [1, 2].map(() => outcomeOf(unblockContact(t.db, adminId, entry.id, 'ก'))),
    );
    expect(both.sort()).toEqual(['INVALID_TRANSITION', 'ok']);
  });
});

describe('AC-51: after cancelling a booking', () => {
  const cancelled = (minutes: number, by: 'BOOKER' | 'ADMIN' = 'BOOKER') =>
    createBooking(t.db, {
      contactEmail: 'PII-Sentinel@example.test',
      status: 'CANCELLED',
      cancelledBy: by,
      cancelledAt: sql`now() - make_interval(mins => ${minutes})`,
    });

  it('minute 59 waits, minute 61 does not', async () => {
    await cancelled(61);
    expect(await outcomeOf(assertNoCooldown(t.db, CONTACT.email))).toBe('ok');
    await cancelled(59);
    const error = await assertNoCooldown(t.db, CONTACT.email).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'BOOKING_COOLDOWN' });
    const { retryAfter } = error as DomainError;
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(61);
  });

  it('only when the booker did it, and only for that email', async () => {
    await cancelled(1, 'ADMIN');
    expect(await outcomeOf(assertNoCooldown(t.db, CONTACT.email))).toBe('ok');
    await cancelled(1);
    expect(await outcomeOf(assertNoCooldown(t.db, 'other@example.test'))).toBe('ok');
  });
});

it('AC-53: the history counts per email and per phone', async () => {
  const both = { contactEmail: 'PII-Sentinel@example.test', contactPhone: CONTACT.phone };
  const emailOnly = { contactEmail: CONTACT.email };
  const phoneOnly = { contactPhone: CONTACT.phone };
  await createBooking(t.db, { ...both, status: 'CANCELLED', cancelledBy: 'BOOKER' });
  await createBooking(t.db, { ...both, status: 'CANCELLED', cancelledBy: 'ADMIN' });
  await createBooking(t.db, { ...emailOnly, status: 'EXPIRED' });
  await createBooking(t.db, { ...phoneOnly, status: 'REJECTED', rejectReason: 'ก' });
  await createBooking(t.db, both);
  await createBooking(t.db);
  await createVisit(t.db, { ...both, status: 'NO_SHOW' });
  await createVisit(t.db, { ...phoneOnly, status: 'NO_SHOW' });
  await createVisit(t.db, { ...emailOnly, status: 'ATTENDED' });

  expect(await contactHistory(t.db, CONTACT)).toEqual({
    email: { bookings: 4, cancelledByBooker: 1, expired: 1, rejected: 0, noShows: 1 },
    phone: { bookings: 4, cancelledByBooker: 1, expired: 0, rejected: 1, noShows: 2 },
  });
  expect(await contactHistory(t.db, { email: 'new@example.test', phone: '0800000000' })).toEqual({
    email: { bookings: 0, cancelledByBooker: 0, expired: 0, rejected: 0, noShows: 0 },
    phone: { bookings: 0, cancelledByBooker: 0, expired: 0, rejected: 0, noShows: 0 },
  });
});
