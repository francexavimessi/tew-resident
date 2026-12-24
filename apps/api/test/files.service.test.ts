import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { files as filesTable, photos } from '../src/db/schema';
import { createFilesService, type FilesService } from '../src/modules/files/service';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import { PRIVATE_IMAGE_VARIANT, PUBLIC_VARIANTS, variantKey } from '../src/storage/uploads';
import { catchPgError, PG_ERROR, useTestDb } from './db';
import { createBooking, createFile, createPhoto, createUser } from './factories';
import { jpeg, pdf } from './fixtures/files';

const t = useTestDb();

let root: string;
let files: FilesService;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-files-service-test-'));
  files = createFilesService({ db: t.db, storage: createLocalStorageDriver(root) });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function storedPaths(): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return (
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
      .map((relative) => relative.split(path.sep).join('/'))
      // The mark of the database (files/database-mark.ts) is not an upload.
      .filter((relative) => !relative.startsWith('databases/'))
      .sort()
  );
}

async function fileRow(id: string) {
  const [row] = await t.db.select().from(filesTable).where(eq(filesTable.id, id));
  return row;
}

describe('files service: upload', () => {
  it('stores the variants and inserts a files row that describes them', async () => {
    const data = await jpeg();
    const uploaded = await files.upload({ kind: 'ROOM_PHOTO', data });

    const row = await fileRow(uploaded.id);
    expect(row).toEqual(uploaded);
    expect(row).toMatchObject({
      kind: 'ROOM_PHOTO',
      ownerUserId: null,
      storageKey: `room_photo/${uploaded.id.slice(0, 2)}/${uploaded.id}`,
      mime: 'image/jpeg',
      sizeBytes: data.length,
      width: 2000,
      height: 1500,
      variants: [...PUBLIC_VARIANTS],
    });
    expect(await storedPaths()).toEqual(
      PUBLIC_VARIANTS.map((variant) => variantKey(uploaded.storageKey, variant)).sort(),
    );
  });

  it('records the owner of a file that belongs to an account', async () => {
    const user = await createUser(t.db);
    const uploaded = await files.upload({
      kind: 'PAYMENT_SLIP',
      data: await jpeg(),
      ownerUserId: user.id,
    });
    expect(await fileRow(uploaded.id)).toMatchObject({
      ownerUserId: user.id,
      variants: [PRIVATE_IMAGE_VARIANT],
    });
  });

  it('removes what it stored when the row cannot be inserted (no orphan files)', async () => {
    // files_owner_ck: a bill slip must have an owner.
    const error = await catchPgError(files.upload({ kind: 'PAYMENT_SLIP', data: pdf() }));
    expect(error).toMatchObject({ code: PG_ERROR.CHECK_VIOLATION, constraint: 'files_owner_ck' });
    expect(await storedPaths()).toEqual([]);
    expect(await t.db.select().from(filesTable)).toEqual([]);
  });

  it("inserts with the caller's transaction when given one", async () => {
    const id = await t.db.transaction(async (tx) => {
      const uploaded = await files.upload({ kind: 'DORM_IMAGE', data: await jpeg() }, tx);
      expect(await tx.select().from(filesTable).where(eq(filesTable.id, uploaded.id))).toHaveLength(
        1,
      );
      return uploaded.id;
    });
    expect(await fileRow(id)).toBeDefined();
  });
});

describe('files service: deleteFile (R13)', () => {
  it('deletes the row and every stored variant', async () => {
    const uploaded = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });

    expect(await files.deleteFile(uploaded.id)).toBe(true);

    expect(await fileRow(uploaded.id)).toBeUndefined();
    expect(await storedPaths()).toEqual([]);
  });

  it('takes the photo that showed the file with it', async () => {
    const uploaded = await files.upload({ kind: 'ROOM_PHOTO', data: await jpeg() });
    await createPhoto(t.db, { fileId: uploaded.id });

    await files.deleteFile(uploaded.id);

    expect(await t.db.select().from(photos)).toEqual([]);
  });

  it('keeps the row and its variants when something still needs the file', async () => {
    const slip = await files.upload({ kind: 'DEPOSIT_SLIP', data: pdf() });
    await createBooking(t.db, { depositSlipFileId: slip.id });

    const error = await catchPgError(files.deleteFile(slip.id));

    expect(error.code).toBe(PG_ERROR.FOREIGN_KEY_VIOLATION);
    expect(await fileRow(slip.id)).toBeDefined();
    expect(await storedPaths()).toEqual([variantKey(slip.storageKey, 'file.pdf')]);
  });

  it('returns false for an id that does not exist or is not a UUID', async () => {
    const orphanRow = await createFile(t.db);
    await files.deleteFile(orphanRow.id);
    expect(await files.deleteFile(orphanRow.id)).toBe(false);
    expect(await files.deleteFile('../../etc/passwd')).toBe(false);
  });
});
