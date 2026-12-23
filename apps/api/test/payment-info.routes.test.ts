import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';
import type { Settings } from '@tew-resident/shared/schemas/settings';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { files } from '../src/db/schema';
import { openBookerSession } from '../src/modules/booker/session';
import { errorOf, signIn, useAdminApi } from './admin-client';
import { testPasswordHash } from './auth-client';
import { useTestDb } from './db';
import { createUser } from './factories';
import { METADATA_MARKER, pdf, svg } from './fixtures/files';
import { QR_TEXT, qrJpegWithExif, qrPng, scanQr, transparentQrPng } from './fixtures/files/qr';

const t = useTestDb();
const client = useAdminApi(t);

const QR = '/api/admin/settings/payment-qr';
const uploadQr = async (file: Buffer) => {
  const res = await client.upload('PUT', QR, { file });
  expect(res.statusCode).toBe(200);
  const { paymentQrUrl } = res.json<{ data: Settings }>().data;
  if (paymentQrUrl === null) throw new Error('no QR in the settings');
  return paymentQrUrl;
};
const info = async (session: string) => {
  const res = await client.api.request({ method: 'GET', url: '/api/my/payment-info', session });
  expect(res.statusCode).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  return res.json<{ data: PaymentInfo }>().data;
};
const booker = async () =>
  (
    await t.db.transaction((tx) =>
      openBookerSession(tx, { scope: 'EMAIL', email: 'booker@example.test' }),
    )
  ).token;

describe('GET /api/my/payment-info (AC-44)', () => {
  it('says that nothing is set up, until there is a way to pay', async () => {
    const resident = await signIn(t.db, await createUser(t.db));
    expect(await info(resident)).toEqual({ configured: false });
    await client.ok('PUT', '/api/admin/settings', {
      paymentAccountName: 'หอพักทดสอบ',
      paymentBankName: 'ธนาคารทดสอบ',
    });
    expect(await info(resident)).toEqual({ configured: false });
  });

  it('shows what the admin saved', async () => {
    const resident = await signIn(t.db, await createUser(t.db));
    await client.ok('PUT', '/api/admin/settings', {
      paymentAccountName: 'หอพักทดสอบ',
      paymentBankName: 'ธนาคารทดสอบ',
      paymentAccountNumber: '123-4-56789-0',
      promptpayId: '081-234-5678',
    });
    const expected = {
      configured: true,
      accountName: 'หอพักทดสอบ',
      bankName: 'ธนาคารทดสอบ',
      accountNumber: '123-4-56789-0',
      promptpayId: '0812345678',
      qrUrl: null,
    };
    expect(await info(resident)).toEqual(expected);
    expect(await info(client.session)).toEqual(expected);
  });

  it('is configured with a QR alone', async () => {
    const qrUrl = await uploadQr(await qrPng());
    expect(await info(client.session)).toEqual({
      configured: true,
      accountName: null,
      bankName: null,
      accountNumber: null,
      promptpayId: null,
      qrUrl,
    });
  });
});

describe('the payment QR', () => {
  const download = (url: string, who: { session?: string; booker?: string } = {}) =>
    client.api.request({ method: 'GET', url, ...who });

  it.each([
    ['a PNG', qrPng, 370],
    ['a large JPEG with EXIF', qrJpegWithExif, 1024],
    ['a transparent PNG', transparentQrPng, 370],
  ])('can still be scanned after %s was uploaded', async (_name, make, side) => {
    const res = await download(await uploadQr(await make()), { session: client.session });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(await scanQr(res.rawPayload)).toBe(QR_TEXT);
    const metadata = await sharp(res.rawPayload).metadata();
    expect(metadata).toMatchObject({ format: 'png', width: side, height: side });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.hasAlpha).toBe(false);
    expect(res.rawPayload.includes(METADATA_MARKER)).toBe(false);
  });

  it('opens for accounts and booker sessions only, and never as public media', async () => {
    const url = await uploadQr(await qrPng());
    const resident = await signIn(t.db, await createUser(t.db));
    const pending = await signIn(
      t.db,
      await createUser(t.db, { mustChangePassword: true, passwordHash: await testPasswordHash() }),
    );
    const bookerToken = await booker();
    const stale = 'A'.repeat(43);
    const status = async (who: { session?: string; booker?: string }) =>
      (await download(url, who)).statusCode;

    expect(await status({})).toBe(401);
    expect(await status({ session: resident })).toBe(200);
    expect(await status({ booker: bookerToken })).toBe(200);
    expect(await status({ session: resident, booker: bookerToken })).toBe(200);
    // One of the two cookies has expired.
    expect(await status({ session: stale, booker: bookerToken })).toBe(200);
    expect(await status({ session: resident, booker: stale })).toBe(200);
    expect(await status({ session: stale, booker: stale })).toBe(401);
    expect(errorOf(await download(url, { session: pending, booker: bookerToken }))).toMatchObject({
      status: 403,
      code: 'PASSWORD_CHANGE_REQUIRED',
    });
    const media = await download(`${url.replace('/api/files/', '/media/')}/w480`);
    expect(media.statusCode).toBe(404);
  });

  it('is replaced and removed together with its file', async () => {
    const first = await uploadQr(await qrPng());
    const second = await uploadQr(await qrPng({ pixelsPerModule: 12 }));
    expect((await download(first, { session: client.session })).statusCode).toBe(404);
    expect(await client.stored()).toHaveLength(1);

    expect((await client.ok<Settings>('DELETE', QR)).paymentQrUrl).toBeNull();
    expect((await download(second, { session: client.session })).statusCode).toBe(404);
    expect(await t.db.select().from(files)).toEqual([]);
    expect(await client.stored()).toEqual([]);
    expect(await info(client.session)).toEqual({ configured: false });
  });

  it.each([
    ['SVG', svg()],
    ['PDF', pdf()],
  ])('refuses %s with 415 and keeps the one there was', async (_name, file) => {
    const url = await uploadQr(await qrPng());
    expect(errorOf(await client.upload('PUT', QR, { file })).status).toBe(415);
    expect((await download(url, { session: client.session })).statusCode).toBe(200);
    expect(await client.stored()).toHaveLength(1);
  });
});
