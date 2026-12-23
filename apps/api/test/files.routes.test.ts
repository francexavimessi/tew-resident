import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { UserRole } from '@tew-resident/shared/schemas/auth';
import { eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { settings } from '../src/db/schema';
import type { ActorResolver } from '../src/modules/files/access';
import { filesRoutes } from '../src/modules/files/routes';
import { createFilesService, type FilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { useTestDb } from './db';
import { createAdmin, createFile, createUser } from './factories';
import { jpeg, pdf, png } from './fixtures/files';

const t = useTestDb();

let parent: string;
let root: string;
let files: FilesService;

beforeEach(async () => {
  // Storage is `<parent>/uploads`; a secret file sits next to it to catch path traversal.
  parent = await mkdtemp(path.join(tmpdir(), 'tew-files-routes-test-'));
  root = path.join(parent, 'uploads');
  await writeFile(path.join(parent, 'secret'), 'SENTINEL-OUTSIDE-STORAGE');
  files = createFilesService({ db: t.db, storage: createLocalStorageDriver(root) });
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

function buildTestApp(resolveActors?: ActorResolver) {
  const env = loadEnv({
    DATABASE_URL: t.url,
    UPLOADS_DIR: root,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
  });
  const app = buildApp(env);
  void app.register(filesRoutes, { files, resolveActors });
  return app;
}

const signedInAs =
  (actor: { userId: string; role: UserRole }): ActorResolver =>
  () =>
    Promise.resolve([{ kind: 'ACCOUNT', ...actor }]);

const AVIF_ACCEPT = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
const WEBP_ACCEPT = 'image/webp,*/*';

type ErrorBody = { error: { code: string } };

async function picture(res: LightMyRequestResponse) {
  return sharp(res.rawPayload).metadata();
}

function expectFileSecurityHeaders(res: LightMyRequestResponse) {
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['content-security-policy']).toBe('sandbox');
}

function expectPrivateHeaders(res: LightMyRequestResponse) {
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(res.headers['x-robots-tag']).toBe('noindex');
}

/** Ids that are not file ids: traversal, encoded traversal, NUL, not a UUID. */
const BAD_IDS = [
  '..%2F..%2Fetc%2Fpasswd',
  '%2e%2e%2f%2e%2e%2fsecret',
  '..%5C..%5Csecret',
  '%00',
  'not-a-uuid',
  `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}%00`,
];

describe('GET /media/:fileId/:size (public pictures)', () => {
  it('serves AVIF when Accept lists image/avif, otherwise WebP, and says it varies by Accept', async () => {
    const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    const app = buildTestApp();

    const avif = await app.inject({
      url: `/media/${photo.id}/w480`,
      headers: { accept: AVIF_ACCEPT },
    });
    expect(avif.statusCode).toBe(200);
    expect(avif.headers['content-type']).toBe('image/avif');
    expect(avif.headers.vary).toMatch(/accept/i);
    expect(await picture(avif)).toMatchObject({ format: 'heif', compression: 'av1', width: 480 });

    for (const accept of [WEBP_ACCEPT, '*/*', undefined]) {
      const res = await app.inject({
        url: `/media/${photo.id}/w480`,
        headers: accept === undefined ? {} : { accept },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(res.headers.vary).toMatch(/accept/i);
      expect(await picture(res)).toMatchObject({ format: 'webp', width: 480 });
    }
  });

  it.each([960, 1600])('serves w%i at that width', async (width) => {
    const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    const res = await buildTestApp().inject({ url: `/media/${photo.id}/w${width}` });
    expect(res.statusCode).toBe(200);
    expect((await picture(res)).width).toBe(width);
  });

  it('serves og.jpg as a 1200×630 JPEG (AC-43)', async () => {
    const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    const res = await buildTestApp().inject({
      url: `/media/${photo.id}/og.jpg`,
      headers: { accept: AVIF_ACCEPT },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(await picture(res)).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  });

  it('can be cached for good, and carries the file security headers', async () => {
    const photo = await files.upload({ kind: 'DORM_IMAGE', data: await jpeg() });
    const res = await buildTestApp().inject({
      url: `/media/${photo.id}/w960`,
      headers: { accept: WEBP_ACCEPT },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expectFileSecurityHeaders(res);
    expect(res.headers['content-disposition']).toBe(`inline; filename="${photo.id}.webp"`);
    expect(Number(res.headers['content-length'])).toBe(res.rawPayload.length);
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });

  it('answers HEAD with the headers and no body', async () => {
    const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    const res = await buildTestApp().inject({ method: 'HEAD', url: `/media/${photo.id}/w480` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.rawPayload.length).toBe(0);
  });

  it.each(['w9999', 'w480.webp', 'w480.avif', 'original', 'file.pdf', 'og.png'])(
    'returns 404 for the size %j',
    async (size) => {
      const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
      const res = await buildTestApp().inject({ url: `/media/${photo.id}/${size}` });
      expect(res.statusCode).toBe(404);
      expect(res.json<ErrorBody>().error.code).toBe('NOT_FOUND');
    },
  );

  it('returns 404 for a slip or any other private file, at every size (AC-4, R2)', async () => {
    const owner = await createUser(t.db);
    const privateFiles = [
      await files.upload({ kind: 'DEPOSIT_SLIP', data: await jpeg() }),
      await files.upload({ kind: 'DEPOSIT_SLIP', data: pdf() }),
      await files.upload({ kind: 'PAYMENT_SLIP', data: await jpeg(), ownerUserId: owner.id }),
      await files.upload({ kind: 'MAINTENANCE_PHOTO', data: await jpeg(), ownerUserId: owner.id }),
    ];
    const app = buildTestApp();

    for (const file of privateFiles) {
      for (const size of ['w480', 'w1600', 'og.jpg']) {
        const res = await app.inject({ url: `/media/${file.id}/${size}` });
        expect(res.statusCode, `${file.kind} ${size}`).toBe(404);
        expect(res.headers['content-type']).toMatch(/^application\/json/);
      }
    }
  });

  it('returns 404 for an id that does not exist', async () => {
    const res = await buildTestApp().inject({ url: `/media/${randomUUID()}/w480` });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 when the stored variant is missing, not 500', async () => {
    const rowWithoutFiles = await createFile(t.db, { kind: 'ROOM_PHOTO' });
    const res = await buildTestApp().inject({ url: `/media/${rowWithoutFiles.id}/w480` });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 for path traversal and malformed ids, and never reads outside storage (R6)', async () => {
    const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    const app = buildTestApp();
    const urls = [
      ...BAD_IDS.map((id) => `/media/${id}/w480`),
      `/media/${photo.id.toUpperCase()}/w480`,
      `/media/${photo.id}/..%2F..%2F..%2F..%2Fsecret`,
      `/media/${photo.id}/../../secret`,
      `/media/${photo.id}/w480%00`,
      '/media/../secret',
    ];

    for (const url of urls) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body).not.toContain('SENTINEL-OUTSIDE-STORAGE');
    }
  });
});

describe('GET /api/files/:fileId (private files)', () => {
  it('answers 401 to everyone in P1, for files that exist and ids that do not (AC-4, AC-22)', async () => {
    const owner = await createUser(t.db);
    const slip = await files.upload({ kind: 'PAYMENT_SLIP', data: pdf(), ownerUserId: owner.id });
    const deposit = await files.upload({ kind: 'DEPOSIT_SLIP', data: await jpeg() });
    const app = buildTestApp();

    for (const id of [slip.id, deposit.id, randomUUID()]) {
      const res = await app.inject({ url: `/api/files/${id}` });
      expect(res.statusCode).toBe(401);
      expect(res.json<ErrorBody>().error.code).toBe('UNAUTHENTICATED');
      expectPrivateHeaders(res);
      expectFileSecurityHeaders(res);
    }
  });

  it.each(BAD_IDS)('returns 404 for the id %j', async (id) => {
    const res = await buildTestApp().inject({ url: `/api/files/${id}` });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('SENTINEL-OUTSIDE-STORAGE');
  });

  describe('with a signed-in actor (the seam that T17/T19/T22 fill)', () => {
    it('lets the owner open their payment slip, privately', async () => {
      const owner = await createUser(t.db);
      const slip = await files.upload({
        kind: 'PAYMENT_SLIP',
        data: await jpeg(),
        ownerUserId: owner.id,
      });
      const app = buildTestApp(signedInAs({ userId: owner.id, role: 'RESIDENT' }));

      const res = await app.inject({ url: `/api/files/${slip.id}` });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(await picture(res)).toMatchObject({ format: 'webp', width: 1600 });
      expectPrivateHeaders(res);
      expectFileSecurityHeaders(res);
      expect(res.headers['content-disposition']).toBe(`inline; filename="${slip.id}.webp"`);
    });

    it('lets ADMIN open a deposit slip PDF, byte for byte', async () => {
      const admin = await createAdmin(t.db);
      const data = pdf();
      const slip = await files.upload({ kind: 'DEPOSIT_SLIP', data });
      const app = buildTestApp(signedInAs({ userId: admin.id, role: 'ADMIN' }));

      const res = await app.inject({ url: `/api/files/${slip.id}` });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.rawPayload.equals(data)).toBe(true);
      expect(res.headers['content-disposition']).toBe(`inline; filename="${slip.id}.pdf"`);
      expectPrivateHeaders(res);
      expectFileSecurityHeaders(res);
    });

    it("returns 404 for someone else's file, as for one that does not exist", async () => {
      const owner = await createUser(t.db);
      const other = await createUser(t.db);
      const slip = await files.upload({
        kind: 'MAINTENANCE_PHOTO',
        data: await jpeg(),
        ownerUserId: owner.id,
      });
      const app = buildTestApp(signedInAs({ userId: other.id, role: 'RESIDENT' }));

      for (const id of [slip.id, randomUUID()]) {
        const res = await app.inject({ url: `/api/files/${id}` });
        expect(res.statusCode).toBe(404);
        expectPrivateHeaders(res);
      }
    });

    it('returns 404 for a public picture, which /media serves', async () => {
      const admin = await createAdmin(t.db);
      const photo = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
      const app = buildTestApp(signedInAs({ userId: admin.id, role: 'ADMIN' }));
      const res = await app.inject({ url: `/api/files/${photo.id}` });
      expect(res.statusCode).toBe(404);
    });
  });
});

describe('GET /media/placeholder/:size (branded placeholder)', () => {
  async function setDormName(name: string) {
    await t.db.update(settings).set({ dormName: name }).where(eq(settings.id, 1));
  }

  it('renders the size asked for, AVIF or WebP by Accept', async () => {
    await setDormName('หอพักทดสอบ');
    const app = buildTestApp();

    const avif = await app.inject({
      url: '/media/placeholder/w480',
      headers: { accept: AVIF_ACCEPT },
    });
    expect(avif.statusCode).toBe(200);
    expect(avif.headers['content-type']).toBe('image/avif');
    expect(avif.headers.vary).toMatch(/accept/i);
    expect(await picture(avif)).toMatchObject({ format: 'heif', width: 480, height: 360 });

    const webp = await app.inject({ url: '/media/placeholder/w1600' });
    expect(webp.headers['content-type']).toBe('image/webp');
    expect(await picture(webp)).toMatchObject({ format: 'webp', width: 1600, height: 1200 });
  });

  it('renders og.jpg at 1200×630 (AC-43 fallback)', async () => {
    const res = await buildTestApp().inject({ url: '/media/placeholder/og.jpg' });
    expect(res.statusCode).toBe(200);
    expect(await picture(res)).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  });

  it('is public but short-lived in caches, with an ETag and the file security headers', async () => {
    const res = await buildTestApp().inject({ url: '/media/placeholder/w960' });
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.headers.etag).toMatch(/^"[0-9a-f-]+"$/);
    expectFileSecurityHeaders(res);
  });

  it('answers 304 to a request that already has the current version', async () => {
    const app = buildTestApp();
    const first = await app.inject({ url: '/media/placeholder/w960' });
    const again = await app.inject({
      url: '/media/placeholder/w960',
      headers: { 'if-none-match': String(first.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
  });

  it.each(['w9999', 'original', 'og.png', 'w480.webp'])(
    'returns 404 for the size %j',
    async (size) => {
      const res = await buildTestApp().inject({ url: `/media/placeholder/${size}` });
      expect(res.statusCode).toBe(404);
    },
  );

  it('changes when the dorm name changes', async () => {
    await setDormName('หอพักชื่อเดิม');
    const app = buildTestApp();
    const before = await app.inject({ url: '/media/placeholder/w480' });

    await setDormName('หอพักชื่อใหม่');
    const after = await app.inject({ url: '/media/placeholder/w480' });

    expect(after.statusCode).toBe(200);
    expect(after.headers.etag).not.toBe(before.headers.etag);
    expect(after.rawPayload.equals(before.rawPayload)).toBe(false);
  });

  it('changes even when raw SQL renames the dorm without touching updated_at', async () => {
    await setDormName('หอพักชื่อเดิม');
    const app = buildTestApp();
    const before = await app.inject({ url: '/media/placeholder/og.jpg' });

    await t.db.execute(sql`UPDATE settings SET dorm_name = 'หอพักแก้ด้วย SQL' WHERE id = 1`);
    const after = await app.inject({ url: '/media/placeholder/og.jpg' });

    expect(after.rawPayload.equals(before.rawPayload)).toBe(false);
  });

  it('shows the logo once the profile has one', async () => {
    await setDormName('หอพักมีโลโก้');
    const app = buildTestApp();
    const before = await app.inject({ url: '/media/placeholder/og.jpg' });

    const logo = await files.upload({ kind: 'DORM_IMAGE', data: await png() });
    await t.db.update(settings).set({ logoFileId: logo.id }).where(eq(settings.id, 1));
    const after = await app.inject({ url: '/media/placeholder/og.jpg' });

    expect(after.statusCode).toBe(200);
    expect(after.rawPayload.equals(before.rawPayload)).toBe(false);
  });
});
