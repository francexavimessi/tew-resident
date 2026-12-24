import type { Readable } from 'node:stream';

import { eq } from 'drizzle-orm';

import type { Database, Queryable } from '../../db/client';
import { files, settings } from '../../db/schema';
import type { StorageDriver } from '../../storage/driver';
import { getPlaceholder, type PlaceholderVersion } from '../../storage/placeholder';
import {
  contentTypeOf,
  deleteStoredUpload,
  type FileKind,
  isPublicKind,
  publicVariantFor,
  storeUpload,
  variantKey,
} from '../../storage/uploads';
import { markFolder } from './database-mark';
import { canOpenPrivateFile, type FileActor, isSlipOf, refusedFile } from './access';

export type FileRow = typeof files.$inferSelect;

export interface UploadRequest {
  kind: FileKind;
  /** The bytes as received (for a request: `readUpload` in ./multipart.ts). */
  data: Buffer;
  /** Required for PAYMENT_SLIP and MAINTENANCE_PHOTO (files_owner_ck). */
  ownerUserId?: string | null;
}

/** A stored file ready to stream to the client. */
export interface ServedFile {
  stream: Readable;
  size: number;
  contentType: string;
  /** For Content-Disposition: the file id (never the client's file name) and extension. */
  filename: string;
}

export interface ServedPlaceholder extends ServedFile {
  etag: string;
}

/** Only `warn` is used: for stored objects that are missing or could not be removed. */
export interface FilesLogger {
  warn(details: Record<string, unknown>, message: string): void;
}

export interface FilesServiceDeps {
  db: Database;
  storage: StorageDriver;
  log?: FilesLogger;
}

export interface FilesService {
  /**
   * Checks and processes the upload (storage/uploads.ts), then inserts its `files` row with `db`
   * (pass a transaction to insert inside it). If the insert fails, the stored variants are removed.
   * If the caller's transaction rolls back later, the caller removes them with `deleteStored`.
   * Throws DomainError 400/413/415 for uploads that are refused.
   */
  upload(request: UploadRequest, db?: Queryable): Promise<FileRow>;
  /** Removes stored variants of a row that is gone or was never written (R13). */
  deleteStored(file: Pick<FileRow, 'storageKey'>): Promise<void>;
  /**
   * Deletes the row, then every stored variant (R13). False if there is no such file. Rows that
   * point at it with ON DELETE RESTRICT (a booking's deposit slip) make it fail with 23503 and
   * nothing is removed.
   */
  deleteFile(fileId: string): Promise<boolean>;
  /** A public picture (ROOM_PHOTO, DORM_IMAGE) at `size`, by Accept. Null means 404. */
  openPublic(fileId: string, size: string, accept: string | undefined): Promise<ServedFile | null>;
  /** A private file that one of the actors may open. Throws what `refusedFile` says (access.ts). */
  openPrivate(fileId: string, actors: readonly FileActor[]): Promise<ServedFile>;
  /** The branded placeholder at `size`, by Accept. Null means 404. */
  openPlaceholder(size: string, accept: string | undefined): Promise<ServedPlaceholder | null>;
}

const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** File ids are lowercase UUIDs. Anything else (traversal, NUL, uppercase) is not a file. */
export function isFileId(value: string): boolean {
  return FILE_ID.test(value);
}

/** Logo variants to draw on the placeholder, best first. */
const LOGO_VARIANTS = ['w960.webp', 'w480.webp', 'w1600.webp'];

const noLog: FilesLogger = { warn: () => undefined };

export function createFilesService({ db, storage, log = noLog }: FilesServiceDeps): FilesService {
  async function deleteStored(file: Pick<FileRow, 'storageKey'>): Promise<void> {
    try {
      await deleteStoredUpload(storage, file.storageKey);
    } catch (error) {
      // Left for housekeeping (T24); the row is already gone or never existed.
      log.warn({ err: error, storageKey: file.storageKey }, 'stored file not removed');
    }
  }

  async function openVariant(
    fileId: string,
    storageKey: string,
    variant: string,
  ): Promise<ServedFile | null> {
    const object = await storage.open(variantKey(storageKey, variant));
    if (!object) {
      log.warn({ fileId, variant }, 'stored file missing');
      return null;
    }
    const extension = variant.slice(variant.lastIndexOf('.') + 1);
    return {
      ...object,
      contentType: contentTypeOf(variant),
      filename: `${fileId}.${extension}`,
    };
  }

  /** A logo for the placeholder: only a public picture, so a private file can never show. */
  async function loadLogo(fileId: string | null): Promise<Buffer | null> {
    if (fileId === null) return null;
    const [logo] = await db
      .select({ kind: files.kind, storageKey: files.storageKey, variants: files.variants })
      .from(files)
      .where(eq(files.id, fileId));
    if (!logo || !isPublicKind(logo.kind)) return null;
    const variant = LOGO_VARIANTS.find((name) => logo.variants.includes(name));
    return variant ? storage.read(variantKey(logo.storageKey, variant)) : null;
  }

  return {
    async upload({ kind, data, ownerUserId = null }, queryable = db) {
      // Before anything is stored, so no other database takes it for a leftover.
      await markFolder(queryable, storage);
      const stored = await storeUpload(storage, { kind, data });
      try {
        const [row] = await queryable
          .insert(files)
          .values({ ...stored, ownerUserId })
          .returning();
        if (!row) throw new Error('insert into files returned no row');
        return row;
      } catch (error) {
        await deleteStored(stored);
        throw error;
      }
    },

    deleteStored,

    async deleteFile(fileId) {
      if (!isFileId(fileId)) return false;
      const [row] = await db
        .delete(files)
        .where(eq(files.id, fileId))
        .returning({ storageKey: files.storageKey });
      if (!row) return false;
      await deleteStored(row);
      return true;
    },

    async openPublic(fileId, size, accept) {
      const variant = publicVariantFor(size, accept);
      if (!variant || !isFileId(fileId)) return null;
      const [row] = await db
        .select({ kind: files.kind, storageKey: files.storageKey, variants: files.variants })
        .from(files)
        .where(eq(files.id, fileId));
      if (!row || !isPublicKind(row.kind) || !row.variants.includes(variant)) return null;
      return openVariant(fileId, row.storageKey, variant);
    },

    async openPrivate(fileId, actors) {
      if (actors.length === 0 || !isFileId(fileId)) throw refusedFile(actors, null);
      const [row] = await db
        .select({
          kind: files.kind,
          ownerUserId: files.ownerUserId,
          storageKey: files.storageKey,
          variants: files.variants,
        })
        .from(files)
        .where(eq(files.id, fileId));
      if (!row) throw refusedFile(actors, null);
      const booker = actors.find((actor) => actor.kind === 'BOOKER')?.booker;
      const isBookersSlip =
        row.kind === 'DEPOSIT_SLIP' && booker !== undefined && (await isSlipOf(db, booker, fileId));
      const subject = { ...row, isBookersSlip };
      if (!actors.some((actor) => canOpenPrivateFile(actor, subject))) {
        throw refusedFile(actors, row.kind);
      }
      // Private files have one variant: w1600.webp or qr.png for a picture, file.pdf for a PDF.
      const [variant] = row.variants;
      const file = variant ? await openVariant(fileId, row.storageKey, variant) : null;
      return file ?? Promise.reject(refusedFile(actors, null));
    },

    async openPlaceholder(size, accept) {
      const variant = publicVariantFor(size, accept);
      if (!variant) return null;
      const [profile] = await db
        .select({
          dormName: settings.dormName,
          logoFileId: settings.logoFileId,
          updatedAt: settings.updatedAt,
        })
        .from(settings)
        .where(eq(settings.id, 1));
      const version: PlaceholderVersion = profile ?? {
        dormName: '',
        logoFileId: null,
        updatedAt: new Date(0),
      };
      const { etag, object } = await getPlaceholder(
        storage,
        { version, loadLogo: () => loadLogo(version.logoFileId) },
        variant,
      );
      const extension = variant.slice(variant.lastIndexOf('.') + 1);
      return {
        ...object,
        etag,
        contentType: contentTypeOf(variant),
        filename: `placeholder.${extension}`,
      };
    },
  };
}
