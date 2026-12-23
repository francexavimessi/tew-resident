import type { PublicSite } from '@tew-resident/shared/schemas/public';
import type { Settings, TestEmailResult } from '@tew-resident/shared/schemas/settings';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { dormImages, files, notificationDeliveries, settings } from '../src/db/schema';
import { createMailer, MailError } from '../src/mail/mailer';
import { errorOf, invalid, signIn, useAdminApi } from './admin-client';
import { createTestApi } from './auth-client';
import { useTestDb } from './db';
import { createAdmin, createOutboxEvent } from './factories';
import { jpegWithGps, pdf, png, svg } from './fixtures/files';
import { startSmtpServer } from './smtp-server';

const t = useTestDb();
const client = useAdminApi(t);

const URL = '/api/admin/settings';
const read = () => client.ok<Settings>('GET', URL);
const save = (changes: object) => client.send('PUT', URL, changes);
const site = () => client.ok<PublicSite>('GET', '/api/public/site');
const picture = () => png({ width: 40, height: 30 });
const fileRows = () => t.db.select({ id: files.id, storageKey: files.storageKey }).from(files);

/** Files on disk and rows in the database are the same uploads. */
async function expectNoOrphans(count: number) {
  const rows = await fileRows();
  expect(rows).toHaveLength(count);
  expect(await client.stored()).toEqual(rows.map((row) => row.storageKey).sort());
}

describe('GET and PUT /api/admin/settings (AC-31)', () => {
  it('saves the profile, shows it on the site at once and records one audit row', async () => {
    const changes = {
      dormName: ' หอพักทดสอบ ',
      tagline: 'ใกล้สถานี',
      description: 'บรรทัดแรก\r\nบรรทัดสอง <b>ตัวหนา</b><script>alert(1)</script>',
      addressLine: '1 ถนนทดสอบ',
      province: 'กรุงเทพมหานคร',
      postalCode: '10900',
      mapUrl: 'https://maps.example.com/dorm',
      geoLat: 13.75,
      geoLng: 100.5,
      contactPhone: '02-123-4567',
      lineId: '@dorm',
      contactEmail: 'Dorm@Example.test',
    };
    const res = await save(changes);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const saved = {
      ...changes,
      dormName: 'หอพักทดสอบ',
      description: 'บรรทัดแรก\nบรรทัดสอง <b>ตัวหนา</b><script>alert(1)</script>',
      contactPhone: '021234567',
      contactEmail: 'dorm@example.test',
    };
    expect(res.json<{ data: Settings }>().data).toMatchObject(saved);
    expect(await read()).toMatchObject(saved);
    expect(await site()).toMatchObject({
      name: 'หอพักทดสอบ',
      description: saved.description,
      address: { line: '1 ถนนทดสอบ', province: 'กรุงเทพมหานคร', postalCode: '10900' },
    });
    expect(await client.audit()).toEqual([
      {
        action: 'SETTINGS_UPDATED',
        entity: 'settings',
        entityId: null,
        data: { fields: Object.keys(changes).sort() },
      },
    ]);
  });

  it('changes only what is sent, and clears with null or an empty text', async () => {
    await save({ dormName: 'หอพักทดสอบ', tagline: 'เดิม', lineId: '@dorm' });
    await save({ tagline: '  ', lineId: null });
    expect(await read()).toMatchObject({ dormName: 'หอพักทดสอบ', tagline: null, lineId: null });
  });

  it('records nothing when nothing is different', async () => {
    await save({ holdHours: 24 });
    expect((await save({ holdHours: 24 })).statusCode).toBe(200);
    expect(await client.audit()).toHaveLength(1);
  });

  it('switches the deposit slip rule of the site (AC-52)', async () => {
    expect((await site()).features).toEqual({ requireDepositSlip: false, visitsEnabled: false });
    await save({ requireDepositSlip: true });
    expect((await site()).features).toEqual({ requireDepositSlip: true, visitsEnabled: false });
  });

  it.each([
    { holdHours: 1 },
    { holdHours: 168 },
    { bookingRequestsPerDay: 1 },
    { bookingRequestsPerDay: 20 },
    { billIssueDay: 1, billDueDay: 28 },
    { waterRateSatang: 0, electricRateSatang: 850 },
    { geoLat: -90, geoLng: 180 },
    { lineId: 'https://line.me/R/ti/p/@dorm' },
    { contactPhone: '0812345678' },
    { promptpayId: '0812345678' },
    { promptpayId: '1-2345-67890-12-3' },
    { paymentAccountNumber: '123-4-56789-0' },
  ])('accepts %j', async (changes) => {
    expect((await save(changes)).statusCode).toBe(200);
  });

  it.each<[object, string]>([
    [{ holdHours: 0 }, 'holdHours'],
    [{ holdHours: 169 }, 'holdHours'],
    [{ holdHours: 1.5 }, 'holdHours'],
    [{ holdHours: '48' }, 'holdHours'],
    [{ bookingRequestsPerDay: 0 }, 'bookingRequestsPerDay'],
    [{ bookingRequestsPerDay: 21 }, 'bookingRequestsPerDay'],
    [{ billIssueDay: 0 }, 'billIssueDay'],
    [{ billDueDay: 29 }, 'billDueDay'],
    [{ waterRateSatang: -1 }, 'waterRateSatang'],
    [{ electricRateSatang: -1 }, 'electricRateSatang'],
    [{ requireDepositSlip: 'yes' }, 'requireDepositSlip'],
    [{ dormName: '  ' }, 'dormName'],
    [{ dormName: null }, 'dormName'],
    [{ dormName: 'หอ\nพัก' }, 'dormName'],
    [{ description: 'ก\u0000ข' }, 'description'],
    [{ postalCode: '1090' }, 'postalCode'],
    [{ mapUrl: 'http://maps.example.com' }, 'mapUrl'],
    [{ mapUrl: 'javascript:alert(1)//https://x' }, 'mapUrl'],
    [{ mapUrl: 'https://' }, 'mapUrl'],
    [{ mapUrl: 'https://user:secret@maps.example.com' }, 'mapUrl'],
    [{ lineId: 'javascript:alert(1)' }, 'lineId'],
    [{ lineId: 'http://line.me/x' }, 'lineId'],
    [{ geoLat: 91, geoLng: 100 }, 'geoLat'],
    [{ geoLat: 13, geoLng: -181 }, 'geoLng'],
    [{ geoLat: 13 }, 'geoLng'],
    [{ contactPhone: '12345' }, 'contactPhone'],
    [{ contactEmail: 'a@b.test, c@d.test' }, 'contactEmail'],
    [{ adminNotifyEmail: 'nobody' }, 'adminNotifyEmail'],
    [{ promptpayId: '081234567' }, 'promptpayId'],
    [{ paymentAccountNumber: '12345678ก' }, 'paymentAccountNumber'],
    [{ paymentAccountNumber: '------' }, 'paymentAccountNumber'],
    [{}, 'root'],
    [{ visitsEnabled: true }, 'root'],
  ])('refuses %j in Thai and changes nothing', async (changes, field) => {
    const before = await read();
    expect(errorOf(await save(changes))).toEqual(invalid(field));
    expect(await read()).toEqual(before);
    expect(await client.audit()).toEqual([]);
  });

  it('keeps both changes of two admins who save different fields at the same time', async () => {
    const other = await signIn(t.db, await createAdmin(t.db));
    const [first, second] = await Promise.all([
      save({ holdHours: 24 }),
      client.api.request({
        method: 'PUT',
        url: URL,
        body: { bookingRequestsPerDay: 5 },
        session: other,
      }),
    ]);
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(await read()).toMatchObject({ holdHours: 24, bookingRequestsPerDay: 5 });
    expect(await client.audit()).toHaveLength(2);
  });

  it('saves nothing when the audit row cannot be written', async () => {
    await t.db.execute(
      sql`ALTER TABLE audit_logs ADD CONSTRAINT test_no_audit CHECK (false) NOT VALID`,
    );
    try {
      expect((await save({ holdHours: 24 })).statusCode).toBe(500);
      const failed = await client.upload('PUT', `${URL}/payment-qr`, { file: await picture() });
      expect(failed.statusCode).toBe(500);
    } finally {
      await t.db.execute(sql`ALTER TABLE audit_logs DROP CONSTRAINT test_no_audit`);
    }
    expect(await read()).toMatchObject({ holdHours: 48, paymentQrUrl: null });
    await expectNoOrphans(0);
  });

  it('keeps payment details, emails and phones out of the audit rows and the log', async () => {
    await save({
      paymentAccountName: 'sentinel-account-name',
      paymentAccountNumber: '987-6-54321-0',
      promptpayId: '0898765432',
      adminNotifyEmail: 'sentinel@example.test',
    });
    for (const text of [JSON.stringify(await client.audit()), client.api.logs()]) {
      expect(text).not.toMatch(/sentinel|987-6|0898765432/);
    }
  });

  it('counts the emails that were given up in the last 24 hours', async () => {
    const failed = async (channel: string, age: string) =>
      t.db.insert(notificationDeliveries).values({
        eventId: (await createOutboxEvent(t.db)).id,
        channel,
        status: 'FAILED',
        updatedAt: sql`now() - ${age}::interval`,
      });
    await failed('email-admin', '1 hour');
    await failed('email-booker', '23 hours');
    await failed('email-booker', '25 hours');
    await failed('in-app', '1 hour');
    expect((await read()).mail).toEqual({ isConfigured: true, failedLast24Hours: 2 });
  });
});

describe('the logo', () => {
  const uploadLogo = async () => client.upload('POST', `${URL}/logo`, { file: await picture() });

  it('is replaced and removed together with its files', async () => {
    const first = await uploadLogo();
    expect(first.statusCode).toBe(200);
    const { logo } = first.json<{ data: Settings }>().data;
    expect((await site()).logo).toEqual(logo);
    await expectNoOrphans(1);

    await uploadLogo();
    const second = await read();
    expect(second.logo?.src).not.toBe(logo?.src);
    await expectNoOrphans(1);

    expect((await client.ok<Settings>('DELETE', `${URL}/logo`)).logo).toBeNull();
    expect((await client.send('DELETE', `${URL}/logo`)).statusCode).toBe(200);
    await expectNoOrphans(0);
    const actions = (await client.audit()).map(({ action, data }) => [action, data]);
    expect(actions).toEqual(Array(3).fill(['SETTINGS_UPDATED', { fields: ['logo'] }]));
  });

  it('leaves one file when two admins replace it at the same time', async () => {
    const answers = await Promise.all([uploadLogo(), uploadLogo()]);
    expect(answers.map((res) => res.statusCode)).toEqual([200, 200]);
    await expectNoOrphans(1);
    expect((await read()).logo).not.toBeNull();
  });

  it.each([
    ['no file', undefined, 400],
    ['SVG', svg(), 415],
    ['PDF', pdf(), 415],
  ])('refuses %s and keeps the logo there was', async (_name, file, status) => {
    await uploadLogo();
    const res = await client.upload('POST', `${URL}/logo`, { file });
    expect(errorOf(res).status).toBe(status);
    expect((await read()).logo).not.toBeNull();
    await expectNoOrphans(1);
  });
});

describe('hero images', () => {
  const HERO = `${URL}/hero-images`;
  const add = async (altText: string) => {
    const res = await client.upload('POST', HERO, { file: await picture(), fields: { altText } });
    expect(res.statusCode).toBe(200);
    return res.json<{ data: Settings }>().data.heroImages;
  };

  it('are added at the end, renamed, reordered and removed', async () => {
    await add('หน้าตึก');
    await add('ล็อบบี้');
    const [front, lobby, garden] = await add('สวน');
    if (!front || !lobby || !garden) throw new Error('three hero images expected');
    expect((await site()).heroImages.map(({ alt }) => alt)).toEqual(['หน้าตึก', 'ล็อบบี้', 'สวน']);

    await client.ok('PATCH', `${HERO}/${lobby.id}`, { altText: 'ห้องโถง' });
    const ids = [garden.id, front.id, lobby.id];
    const ordered = await client.ok<Settings>('PUT', `${HERO}/order`, { ids });
    expect(ordered.heroImages.map(({ id }) => id)).toEqual(ids);
    expect((await site()).heroImages.map(({ alt }) => alt)).toEqual(['สวน', 'หน้าตึก', 'ห้องโถง']);

    await client.ok('DELETE', `${HERO}/${front.id}`);
    expect((await read()).heroImages.map(({ id }) => id)).toEqual([garden.id, lobby.id]);
    await expectNoOrphans(2);
    expect((await client.audit()).map(({ action }) => action)).toEqual([
      ...Array<string>(3).fill('HERO_IMAGE_CREATED'),
      'HERO_IMAGE_UPDATED',
      'HERO_IMAGE_REORDERED',
      'HERO_IMAGE_DELETED',
    ]);
  });

  it('need an alt text before the picture is even processed', async () => {
    for (const fields of [{}, { altText: '  ' }] as Record<string, string>[]) {
      const res = await client.upload('POST', HERO, { file: await picture(), fields });
      expect(errorOf(res)).toEqual(invalid('altText'));
    }
    const noFile = await client.upload('POST', HERO, { fields: { altText: 'หน้าตึก' } });
    expect(errorOf(noFile)).toEqual(invalid('file'));
    await expectNoOrphans(0);
  });

  it('lose nothing of a photo but its metadata', async () => {
    const res = await client.upload('POST', HERO, {
      file: await jpegWithGps({ width: 60, height: 40 }),
      fields: { altText: 'หน้าตึก' },
    });
    expect(res.statusCode).toBe(200);
    const src = res.json<{ data: Settings }>().data.heroImages[0]?.src;
    const media = await client.api.request({ method: 'GET', url: `${src}/w1600` });
    expect(media.rawPayload.includes('Exif')).toBe(false);
  });

  it('answer 404 for an id that is not there', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const target of [id, 'not-an-id']) {
      expect(errorOf(await client.send('DELETE', `${HERO}/${target}`)).status).toBe(404);
      const renamed = await client.send('PATCH', `${HERO}/${target}`, { altText: 'ก' });
      expect(errorOf(renamed).status).toBe(404);
    }
  });

  it('refuse an order that is not exactly the list', async () => {
    await add('หน้าตึก');
    const [front, lobby] = await add('ล็อบบี้');
    if (!front || !lobby) throw new Error('two hero images expected');
    const missing = await client.send('PUT', `${HERO}/order`, { ids: [lobby.id] });
    expect(errorOf(missing)).toMatchObject({ status: 409, code: 'LIST_CHANGED' });
    const twice = await client.send('PUT', `${HERO}/order`, { ids: [lobby.id, lobby.id] });
    expect(errorOf(twice)).toEqual(invalid('ids'));
    const rows = await t.db.select().from(dormImages).orderBy(dormImages.sortOrder);
    expect(rows.map((row) => row.id)).toEqual([front.id, lobby.id]);
  });
});

describe('POST /api/admin/settings/test-email (AC-32)', () => {
  const TEST = `${URL}/test-email`;
  const ADMIN_EMAIL = 'owner@example.test';
  const setUp = () => save({ dormName: 'หอพักทดสอบ', adminNotifyEmail: ADMIN_EMAIL });
  const sendTest = () => client.ok<TestEmailResult>('POST', TEST);

  it('sends one email to the saved admin address, whatever the request says', async () => {
    await setUp();
    const result = await client.ok('POST', TEST, { to: 'victim@example.test' });
    expect(result).toEqual({ sent: true, to: ADMIN_EMAIL, message: null, detail: null });
    expect(client.mail.messages.map(({ to }) => to)).toEqual([ADMIN_EMAIL]);
    expect(client.mail.messages[0]?.subject).toContain('หอพักทดสอบ');
  });

  it('asks for the address first when there is none', async () => {
    expect(errorOf(await client.send('POST', TEST))).toEqual(invalid('adminNotifyEmail'));
  });

  it('waits at most 10 seconds', async () => {
    await setUp();
    const timeouts: (number | undefined)[] = [];
    const mailer = {
      send: (_message: unknown, options?: { timeoutMs?: number }) => {
        timeouts.push(options?.timeoutMs);
        return Promise.resolve();
      },
    };
    const api = createTestApi(t.db, {}, { mailer });
    await api.request({ method: 'POST', url: TEST, session: client.session });
    await api.app.close();
    expect(timeouts).toEqual([10_000]);
  });

  it('says so when the server has no SMTP_URL', async () => {
    await setUp();
    const api = createTestApi(t.db);
    const res = await api.request({ method: 'POST', url: TEST, session: client.session });
    const settingsRes = await api.request({ method: 'GET', url: URL, session: client.session });
    await api.app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: TestEmailResult }>().data).toEqual({
      sent: false,
      to: ADMIN_EMAIL,
      message: expect.stringContaining('SMTP_URL'),
      detail: null,
    });
    expect(settingsRes.json<{ data: Settings }>().data.mail.isConfigured).toBe(false);
  });

  it('tells what the server answered, without the login or the recipient', async () => {
    await setUp();
    const smtp = await startSmtpServer({ RCPT: `550 no such user ${ADMIN_EMAIL}` });
    const mailer = createMailer({ SMTP_URL: smtp.url, MAIL_FROM: 'no-reply@example.test' });
    const api = createTestApi(t.db, {}, { mailer });
    const res = await api.request({ method: 'POST', url: TEST, session: client.session });
    await api.app.close();
    await smtp.close();
    expect(res.json<{ data: TestEmailResult }>().data).toEqual({
      sent: false,
      to: ADMIN_EMAIL,
      message: expect.stringMatching(/[ก-๙]/),
      detail: 'SMTP EENVELOPE 550 (RCPT TO)',
    });
    expect(api.logs()).not.toContain(ADMIN_EMAIL);
  });

  it('keeps the SMTP password out of the answer and the log', async () => {
    await setUp();
    const mailer = createMailer({
      SMTP_URL: 'smtp://user:sentinel-smtp-password@127.0.0.1:1',
      MAIL_FROM: 'no-reply@example.test',
    });
    const api = createTestApi(t.db, {}, { mailer });
    const res = await api.request({ method: 'POST', url: TEST, session: client.session });
    await api.app.close();
    expect(res.json<{ data: TestEmailResult }>().data.sent).toBe(false);
    expect(res.body + api.logs()).not.toContain('sentinel-smtp-password');
  });

  it('cannot flood anyone: five an hour for the whole dorm, also after changing the address', async () => {
    await setUp();
    const answers = await Promise.all(Array.from({ length: 6 }, () => client.send('POST', TEST)));
    expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 429]);
    await save({ adminNotifyEmail: 'other@example.test' });
    const refused = await client.send('POST', TEST);
    expect(errorOf(refused)).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(refused.headers['retry-after']).toBeDefined();
    expect(client.mail.messages).toHaveLength(5);
  });

  it('does not count attempts that certainly reached nobody', async () => {
    await setUp();
    client.mail.failWith(new MailError('SMTP EAUTH 535 (AUTH PLAIN)', { maybeSent: false }));
    for (let attempt = 0; attempt < 6; attempt += 1) expect((await sendTest()).sent).toBe(false);
    client.mail.failWith(undefined);
    expect((await sendTest()).sent).toBe(true);
  });
});

it('answers with the settings row even after its logo file was deleted by hand', async () => {
  const res = await client.upload('POST', `${URL}/logo`, { file: await picture() });
  const id = res.json<{ data: Settings }>().data.logo?.src.replace('/media/', '');
  await t.db.delete(files).where(eq(files.id, id ?? ''));
  const [row] = await t.db.select({ logo: settings.logoFileId }).from(settings);
  expect(row?.logo).toBeNull();
  expect((await read()).logo).toBeNull();
});
