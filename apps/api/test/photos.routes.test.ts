import { chmod } from 'node:fs/promises';
import path from 'node:path';

import type { AdminPhoto } from '@tew-resident/shared/schemas/photos';
import type { PublicRoomDetail, PublicSitemap } from '@tew-resident/shared/schemas/public';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

import { lockRoom } from '../src/db/room-lock';
import { files, photos, rooms, roomTypes } from '../src/db/schema';
import { errorOf, invalid, useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { holdOpen, releaseHeld, untilBlockedBy } from './domain';
import { createPhoto, createRoom, createRoomType } from './factories';
import { exeRenamedAsJpg, jpegWithGps, pdf, png, svg } from './fixtures/files';
import { UNKNOWN } from './room-client';

const t = useTestDb();
const client = useAdminApi(t);
afterEach(releaseHeld);

const picture = () => png({ width: 20, height: 15 });
const ofRoom = (id: string) => `/api/admin/rooms/${id}/photos`;
const ofType = (id: string) => `/api/admin/room-types/${id}/photos`;
const PHOTO = '/api/admin/photos';
const upload = async (url: string, fields: Record<string, string> = {}, file?: Buffer) =>
  client.upload('POST', url, { file: file ?? (await picture()), fields });
const listOf = (res: { json<T>(): T }) => res.json<{ data: AdminPhoto[] }>().data;
const covers = (list: AdminPhoto[]) => list.map(({ isCover }) => isCover);
const detail = (number: string) =>
  client.ok<PublicRoomDetail>('GET', `/api/public/rooms/${number}`);

/** Files on disk and rows in the database are the same uploads. */
async function expectNoOrphans(count: number) {
  const rows = await t.db.select({ storageKey: files.storageKey }).from(files);
  expect(rows).toHaveLength(count);
  expect(await client.stored()).toEqual(rows.map(({ storageKey }) => storageKey).sort());
}

async function threePhotos(url: string): Promise<AdminPhoto[]> {
  let list: AdminPhoto[] = [];
  for (let n = 0; n < 3; n += 1) list = listOf(await upload(url));
  return list;
}

describe('uploading photos (AC-40)', () => {
  it('adds to the end; the first is the cover; an empty alt text follows the room', async () => {
    const type = await createRoomType(t.db, { nameTh: 'แอร์' });
    const room = await createRoom(t.db, { number: '301', roomTypeId: type.id });
    const res = await upload(ofRoom(room.id), { altText: ' ' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const second = await upload(ofRoom(room.id), {
      ...{ category: 'BATHROOM', altText: 'ห้องน้ำใหม่', caption: 'ปรับปรุง 2569' },
    });
    expect(listOf(second)).toEqual([
      {
        id: expect.any(String),
        src: expect.stringMatching(/^\/media\//),
        altText: null,
        defaultAlt: 'ห้อง 301 แอร์ 24 ตร.ม.',
        caption: null,
        category: 'ROOM',
        isCover: true,
      },
      {
        ...{ id: expect.any(String), src: expect.any(String), altText: 'ห้องน้ำใหม่' },
        defaultAlt: 'ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ',
        ...{ caption: 'ปรับปรุง 2569', category: 'BATHROOM', isCover: false },
      },
    ]);
    const { gallery, cover } = await detail('301');
    expect(gallery.map(({ alt }) => alt)).toEqual(['ห้อง 301 แอร์ 24 ตร.ม.', 'ห้องน้ำใหม่']);
    expect(cover.src).toBe(listOf(second)[0]?.src);
    expect(await client.audit()).toMatchObject([
      { action: 'PHOTO_CREATED', entity: 'photo', data: { roomId: room.id } },
      { action: 'PHOTO_CREATED' },
    ]);
    await expectNoOrphans(2);
  });

  it('shows photos of the type for a room without its own, and lists them with the type', async () => {
    const type = await createRoomType(t.db, { nameTh: 'แอร์' });
    await createRoom(t.db, { number: '301', roomTypeId: type.id });
    const [photo] = listOf(await upload(ofType(type.id), { category: 'VIEW' }));
    expect(photo?.defaultAlt).toBe('ห้องแอร์ – วิว');
    expect((await detail('301')).cover.src).toBe(photo?.src);
    const [listed] = await client.ok<RoomType[]>('GET', '/api/admin/room-types');
    expect(listed?.photos).toEqual([photo]);
  });

  it('keeps no metadata of the camera', async () => {
    const { id } = await createRoom(t.db);
    const [photo] = listOf(
      await upload(ofRoom(id), {}, await jpegWithGps({ width: 60, height: 40 })),
    );
    const served = await client.send('GET', `${photo?.src}/w480`);
    expect((await sharp(served.rawPayload).metadata()).exif).toBeUndefined();
  });

  it.each([
    ['a program', () => exeRenamedAsJpg(), 415, 'UNSUPPORTED_FILE_TYPE'],
    ['an SVG', () => svg(), 415, 'UNSUPPORTED_FILE_TYPE'],
    ['a PDF', () => pdf(), 415, 'UNSUPPORTED_FILE_TYPE'],
    ['a file over 5 MB', () => Buffer.alloc(5_242_881, 1), 413, 'FILE_TOO_LARGE'],
  ])('refuses %s', async (_what, file, status, code) => {
    const { id } = await createRoom(t.db);
    expect(errorOf(await upload(ofRoom(id), {}, file()))).toMatchObject({ status, code });
    await expectNoOrphans(0);
  });

  it('refuses bad fields, no file, and a room or type that is not there', async () => {
    const { id, roomTypeId } = await createRoom(t.db);
    expect(errorOf(await upload(ofRoom(id), { category: 'KITCHEN' }))).toEqual(invalid('category'));
    expect(errorOf(await upload(ofRoom(id), { isCover: 'true' }))).toEqual(invalid('root'));
    expect(errorOf(await client.upload('POST', ofType(roomTypeId), {}))).toEqual(invalid('file'));
    for (const url of [ofRoom(UNKNOWN), ofType(UNKNOWN), ofRoom('x')]) {
      expect((await upload(url)).statusCode).toBe(404);
    }
    await t.db.update(rooms).set({ archivedAt: new Date() });
    expect(errorOf(await upload(ofRoom(id))).code).toBe('INVALID_TRANSITION');
    await expectNoOrphans(0);
  });

  it('takes 20 photos one after the other, and not one more', async () => {
    const { id } = await createRoom(t.db);
    for (let n = 1; n <= 20; n += 1) {
      const res = await upload(ofRoom(id));
      expect(res.statusCode, `photo ${n}`).toBe(201);
    }
    // Refused before the picture is looked at: these bytes are none.
    const res = await upload(ofRoom(id), {}, Buffer.from('no picture'));
    expect(errorOf(res)).toEqual(invalid('file'));
    await expectNoOrphans(20);
  });

  it('takes only as many as there is room for when they come at once', async () => {
    const room = await createRoom(t.db);
    for (let n = 0; n < 18; n += 1) {
      await createPhoto(t.db, { roomId: room.id, sortOrder: n, isCover: n === 0 });
    }
    const answers = await Promise.all([1, 2, 3, 4].map(() => upload(ofRoom(room.id))));
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, 201, 400, 400]);
    expect(await t.db.$count(photos)).toBe(20);
    expect(await client.stored()).toHaveLength(2);
  });

  it('makes one cover of two first photos', async () => {
    const { id } = await createRoom(t.db);
    const answers = await Promise.all([upload(ofRoom(id)), upload(ofRoom(id))]);
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([201, 201]);
    expect(await t.db.$count(photos, eq(photos.isCover, true))).toBe(1);
  });

  it.each(['room', 'type'] as const)(
    'leaves no file behind when the %s is removed meanwhile',
    async (what) => {
      const room = await createRoom(t.db);
      const type = await createRoomType(t.db);
      const removing = await holdOpen(t.db, async (tx) => {
        await lockRoom(tx, room.id);
        await tx.delete(rooms).where(eq(rooms.id, room.id));
        await tx.delete(roomTypes).where(eq(roomTypes.id, type.id));
      });
      const adding = upload(what === 'room' ? ofRoom(room.id) : ofType(type.id));
      await untilBlockedBy(t.pool, removing.tx);
      await removing.commit();
      expect((await adding).statusCode).toBe(404);
      await expectNoOrphans(0);
    },
  );
});

describe.each([
  ['a room', ofRoom, async () => (await createRoom(t.db)).id],
  ['a room type', ofType, async () => (await createRoomType(t.db)).id],
] as const)('the photos of %s', (_what, url, create) => {
  it('take a new order, which leaves the cover where it is', async () => {
    const at = url(await create());
    const [a, b, c] = (await threePhotos(at)).map(({ id }) => id);
    const list = await client.ok<AdminPhoto[]>('PUT', `${at}/order`, { photoIds: [c, a, b] });
    expect(list.map(({ id }) => id)).toEqual([c, a, b]);
    expect(covers(list)).toEqual([false, true, false]);

    const { id: foreign } = await createPhoto(t.db);
    for (const photoIds of [[a, b], [a, b, foreign], [a, b, c, foreign], []]) {
      const res = await client.send('PUT', `${at}/order`, { photoIds });
      expect(errorOf(res)).toMatchObject({ status: 409, code: 'LIST_CHANGED' });
    }
    for (const body of [{ photoIds: [a, a, b] }, { ids: [a, b, c] }, { photoIds: ['x'] }]) {
      expect((await client.send('PUT', `${at}/order`, body)).statusCode).toBe(400);
    }
    const missing = await client.send('PUT', `${url(UNKNOWN)}/order`, { photoIds: [] });
    expect(missing.statusCode).toBe(404);
  });

  it('always have exactly one cover', async () => {
    const at = url(await create());
    const [a, b, c] = (await threePhotos(at)).map(({ id }) => id);
    const second = await client.ok<AdminPhoto[]>('PATCH', `${PHOTO}/${b}`, { isCover: true });
    expect(covers(second)).toEqual([false, true, false]);
    const none = await client.send('PATCH', `${PHOTO}/${b}`, { isCover: false });
    expect(errorOf(none)).toEqual(invalid('isCover'));

    // Without the cover, the first of the others.
    await client.ok('PUT', `${at}/order`, { photoIds: [c, b, a] });
    const left = await client.ok<AdminPhoto[]>('DELETE', `${PHOTO}/${b}`);
    expect(left.map(({ id, isCover }) => [id, isCover])).toEqual([
      [c, true],
      [a, false],
    ]);
    expect(covers(await client.ok<AdminPhoto[]>('DELETE', `${PHOTO}/${a}`))).toEqual([true]);
    expect(await client.ok('DELETE', `${PHOTO}/${c}`)).toEqual([]);
    await expectNoOrphans(0);
  });

  it('keep one cover when admins choose and delete at the same moment', async () => {
    const at = url(await create());
    const [a, b, c] = (await threePhotos(at)).map(({ id }) => id);
    const answers = await Promise.all([
      client.send('PATCH', `${PHOTO}/${b}`, { isCover: true }),
      client.send('PATCH', `${PHOTO}/${c}`, { isCover: true }),
      client.send('DELETE', `${PHOTO}/${a}`),
    ]);
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200]);
    expect(await t.db.$count(photos, eq(photos.isCover, true))).toBe(1);
  });
});

describe('changing and deleting a photo', () => {
  it('changes only what is sent; an empty alt text goes back to the usual one', async () => {
    const room = await createRoom(t.db, { number: '301' });
    const [photo] = listOf(await upload(ofRoom(room.id), { altText: 'เดิม', caption: 'คำบรรยาย' }));
    const change = (body: object) => client.send('PATCH', `${PHOTO}/${photo?.id}`, body);
    expect(listOf(await change({ category: 'VIEW' }))).toEqual([
      { ...photo, category: 'VIEW', defaultAlt: expect.stringContaining('วิว') },
    ]);
    expect(listOf(await change({ altText: '' }))).toMatchObject([
      { altText: null, caption: 'คำบรรยาย' },
    ]);
    expect((await detail('301')).cover.alt).toMatch(/^ห้อง 301 .* – วิว$/);
    for (const [body, field] of [
      [{ category: 'X' }, 'category'],
      [{ caption: 'ก'.repeat(201) }, 'caption'],
      [{ sortOrder: 1 }, 'root'],
      [{}, 'root'],
    ] as const) {
      expect(errorOf(await change(body))).toEqual(invalid(field));
    }
  });

  it('deletes every stored variant, and the address answers 404', async () => {
    const { id } = await createRoom(t.db);
    const [photo] = listOf(await upload(ofRoom(id)));
    expect((await client.send('GET', `${photo?.src}/w480`)).statusCode).toBe(200);
    expect(await client.ok('DELETE', `${PHOTO}/${photo?.id}`)).toEqual([]);
    expect((await client.send('GET', `${photo?.src}/w480`)).statusCode).toBe(404);
    await expectNoOrphans(0);
    expect((await client.audit()).at(-1)).toMatchObject({ action: 'PHOTO_DELETED' });
    for (const gone of [photo?.id, UNKNOWN, 'x']) {
      expect((await client.send('DELETE', `${PHOTO}/${gone}`)).statusCode).toBe(404);
      const res = await client.send('PATCH', `${PHOTO}/${gone}`, { caption: 'ก' });
      expect(res.statusCode).toBe(404);
    }
  });

  it('tells the sitemap that the page changed', async () => {
    const { id } = await createRoom(t.db);
    const [photo] = listOf(await upload(ofRoom(id)));
    const old = sql`now() - interval '1 day'`;
    await t.db.update(photos).set({ updatedAt: old });
    await t.db.update(rooms).set({ updatedAt: old });
    await t.db.update(roomTypes).set({ updatedAt: old });
    await t.db.execute(sql`UPDATE floors SET updated_at = now() - interval '1 day'`);
    await client.ok('DELETE', `${PHOTO}/${photo?.id}`);
    const { rooms: pages } = await client.ok<PublicSitemap>('GET', '/api/public/sitemap');
    const age = Date.now() - Date.parse(pages[0]?.lastModified ?? '');
    expect(age).toBeLessThan(60 * 60_000);
  });

  it('succeeds when the file cannot be deleted', async () => {
    const { id } = await createRoom(t.db);
    const [photo] = listOf(await upload(ofRoom(id)));
    const [key] = await client.stored();
    const folder = path.dirname(path.join(client.uploads, key ?? ''));
    await chmod(folder, 0o500);
    try {
      expect(await client.ok('DELETE', `${PHOTO}/${photo?.id}`)).toEqual([]);
    } finally {
      await chmod(folder, 0o700);
    }
    expect(await t.db.$count(photos)).toBe(0);
  });
});

describe('/api/admin/room-types/:id/floor-plan', () => {
  it('is uploaded, replaced and removed, with its file', async () => {
    const type = await createRoomType(t.db, { nameTh: 'แอร์' });
    await createRoom(t.db, { number: '301', roomTypeId: type.id });
    const url = `/api/admin/room-types/${type.id}/floor-plan`;
    const put = async () =>
      (await client.upload('PUT', url, { file: await picture() })).json<{ data: RoomType }>().data;
    const first = await put();
    expect(first.floorPlan).toEqual({ src: expect.any(String), alt: 'แปลนห้องแอร์' });
    const second = await put();
    expect(second.floorPlan?.src).not.toBe(first.floorPlan?.src);
    expect((await detail('301')).floorPlan).toEqual(second.floorPlan);
    await expectNoOrphans(1);

    expect(await client.ok('DELETE', url)).toMatchObject({ floorPlan: null });
    expect(await client.ok('DELETE', url)).toMatchObject({ floorPlan: null });
    await expectNoOrphans(0);
    expect((await client.audit()).map(({ action, data }) => [action, data])).toEqual(
      Array(3).fill(['ROOM_TYPE_UPDATED', { fields: ['floorPlan'] }]),
    );
  });

  it('refuses no file, and a type that is not there or goes meanwhile', async () => {
    const type = await createRoomType(t.db);
    const url = (id: string) => `/api/admin/room-types/${id}/floor-plan`;
    expect(errorOf(await client.upload('PUT', url(type.id), {}))).toEqual(invalid('file'));
    expect((await client.send('DELETE', url(UNKNOWN))).statusCode).toBe(404);
    const removing = await holdOpen(t.db, (tx) =>
      tx.delete(roomTypes).where(eq(roomTypes.id, type.id)),
    );
    const adding = client.upload('PUT', url(type.id), { file: await picture() });
    await untilBlockedBy(t.pool, removing.tx);
    await removing.commit();
    expect((await adding).statusCode).toBe(404);
    await expectNoOrphans(0);
  });
});
