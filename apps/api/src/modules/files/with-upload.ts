import { eq } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { files } from '../../db/schema';
import type { FileRow, FilesService, UploadRequest } from './service';

/**
 * Stores an upload and then runs the transaction that refers to it. Pictures take seconds to
 * process, so this happens before the transaction. If that fails, the file is removed again; if it
 * was committed after all, deleting the row takes the reference with it (ON DELETE).
 */
export const createWithUpload =
  (db: Database, storedFiles: FilesService) =>
  async <Result>(
    upload: UploadRequest,
    run: (tx: Transaction, file: FileRow) => Promise<Result>,
  ): Promise<Result> => {
    const file = await storedFiles.upload(upload);
    try {
      return await db.transaction((tx) => run(tx, file));
    } catch (error) {
      // The first error is the one to report; housekeeping (T24) finds what is left.
      await storedFiles.deleteFile(file.id).catch(() => false);
      throw error;
    }
  };

/** Deletes the row now; the caller removes what is stored after the commit (`deleteStored`). */
export const deleteFileRow = async (tx: Transaction, fileId: string) =>
  (
    await tx.delete(files).where(eq(files.id, fileId)).returning({ storageKey: files.storageKey })
  )[0];
