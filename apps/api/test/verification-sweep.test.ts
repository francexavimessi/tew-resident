import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { bookings, emailVerifications, files } from '../src/db/schema';
import { createVerificationService } from '../src/modules/verification/service';
import { confirmBooking } from '../src/modules/bookings/confirm';
import { useTestDb } from './db';
import { createRoom } from './factories';
import { useJobs } from './job-client';
import { TEST_HMAC_KEY } from './mail-capture';
import { createTestVerification, newIp, verificationRow } from './verification-client';

const t = useTestDb();
const client = useJobs(t);

const ago = (interval: string) => sql`now() - ${interval}::interval`;
const age = (id: string, created: string, linkEnds: string | null = null) =>
  t.db
    .update(emailVerifications)
    .set({ createdAt: ago(created), linkExpiresAt: linkEnds === null ? null : ago(linkEnds) })
    .where(eq(emailVerifications.id, id));
const remaining = async () =>
  (await t.db.select({ id: emailVerifications.id }).from(emailVerifications)).map(({ id }) => id);
const sweep = () => client.details('verification-sweep');

async function requestWithSlip(email: string) {
  const slip = await client.upload('DEPOSIT_SLIP');
  const { service } = createTestVerification(t.db, { BOOKING: confirmBooking });
  const { verificationId } = await service.createRequest({
    purpose: 'BOOKING',
    email,
    ip: newIp(),
    payload: { contactName: 'ชื่อ-SENTINEL' },
    depositSlipFileId: slip.id,
  });
  return { id: verificationId, slip };
}

describe('verification sweep (AC-48)', () => {
  it('deletes a request of 24 h 1 min with its slip, and keeps one of 23 h 59 min', async () => {
    const old = await requestWithSlip('old@example.test');
    const recent = await requestWithSlip('recent@example.test');
    await age(old.id, '24 hours 1 minute');
    await age(recent.id, '23 hours 59 minutes');

    expect(await sweep()).toEqual({ requests: 1, files: 1 });

    expect(await remaining()).toEqual([recent.id]);
    expect((await t.db.select().from(files)).map(({ id }) => id)).toEqual([recent.slip.id]);
    expect(await client.stored()).toEqual([`${recent.slip.storageKey}/file.pdf`]);
    expect(client.logs()).not.toMatch(/SENTINEL|example\.test/);
  });

  it('keeps an old request while the link of its last email still works', async () => {
    const { id } = await requestWithSlip('resent@example.test');
    await age(id, '30 hours', '-2 hours');
    expect(await sweep()).toEqual({ requests: 0, files: 0 });
    await age(id, '30 hours', '1 second');
    expect(await sweep()).toEqual({ requests: 1, files: 1 });
  });

  it('leaves confirmed requests, which have no form any more, and lookups follow the same rule', async () => {
    const verification = createTestVerification(t.db, {
      BOOKING: () => Promise.resolve({ outcome: 'VALIDATION', message: 'ข้อมูลไม่ถูกต้อง' }),
    });
    const { id, code } = await verification.requestAndRead();
    await verification.service.confirmCode(id, code);
    await age(id, '3 days', '2 days');
    const lookup = await verification.service.createRequest({
      purpose: 'LOOKUP',
      email: 'nobody@example.test',
      ip: newIp(),
    });
    await age(lookup.verificationId, '25 hours', '1 hour');
    expect(await sweep()).toMatchObject({ requests: 1 });
    expect(await verificationRow(t.db, id)).toMatchObject({ payload: null });
    expect(await remaining()).toEqual([id]);
  });

  it('leaves a request that is being confirmed at this moment', async () => {
    const { id, slip } = await requestWithSlip('now@example.test');
    await age(id, '25 hours');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const confirming = t.db.transaction(async (tx) => {
      await tx.select().from(emailVerifications).where(eq(emailVerifications.id, id)).for('update');
      locked();
      await held;
    });
    await ready;
    expect(await sweep()).toEqual({ requests: 0, files: 0 });
    release();
    await confirming;
    expect(await client.stored()).toEqual([`${slip.storageKey}/file.pdf`]);
    expect(await sweep()).toEqual({ requests: 1, files: 1 });
  });

  it('keeps a slip that a booking refers to', async () => {
    const { id, slip } = await requestWithSlip('booked@example.test');
    const room = await createRoom(t.db);
    await t.db.insert(bookings).values({
      roomId: room.id,
      source: 'WEB',
      moveInDate: '2027-05-01',
      contactName: 'ก',
      contactEmail: 'booked@example.test',
      contactPhone: '0800000001',
      depositSlipFileId: slip.id,
      quotedRentSatang: 100,
      quotedDepositSatang: 100,
      holdExpiresAt: sql`now() + interval '1 day'`,
      consentAt: sql`now()`,
      emailVerifiedAt: sql`now()`,
    });
    await age(id, '25 hours');
    expect(await sweep()).toEqual({ requests: 1, files: 0 });
    expect(await client.stored()).toEqual([`${slip.storageKey}/file.pdf`]);
  });

  it('works through more than one batch', async () => {
    await t.db.insert(emailVerifications).values(
      Array.from({ length: 230 }, (_, n) => ({
        purpose: 'LOOKUP' as const,
        email: `many${n}@example.test`,
        ipHmac: 'a'.repeat(64),
        createdAt: ago('2 days'),
      })),
    );
    expect(await sweep()).toEqual({ requests: 230, files: 0 });
  });

  it('a deleted request answers as one that never was', async () => {
    const { id } = await requestWithSlip('gone@example.test');
    await age(id, '25 hours');
    await sweep();
    const service = createVerificationService({
      db: t.db,
      hmacKey: TEST_HMAC_KEY,
      mailHourlyCap: 200,
      handlers: {},
      log: { error: () => undefined },
    });
    await expect(service.confirmCode(id, '123456')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
