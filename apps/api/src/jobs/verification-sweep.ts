import { inArray } from 'drizzle-orm';

import type { Database } from '../db/client';
import { emailVerifications } from '../db/schema';
import type { FilesService } from '../modules/files/service';
import { isAbandoned } from '../modules/verification/service';
import { inBatches } from './batches';
import { deleteUnreferencedFiles, findUnreferenced } from './delete-files';
import type { LockedJob } from './job';

/** Smaller than other batches: each request can have a slip to delete. */
const BATCH = 100;

/**
 * Deletes requests whose email was not confirmed in time, with the form in them and the slip that
 * came with it (AC-48). A request that is being confirmed or sent at this moment is locked: it is
 * left for the next sweep, which looks at it again.
 */
export const verificationSweep = (
  db: Database,
  storedFiles: Pick<FilesService, 'deleteStored'>,
): LockedJob => ({
  name: 'verification-sweep',
  command: 'verification-sweep',
  schedule: { kind: 'every', ms: 15 * 60_000, jitterMs: 30_000 },
  async run({ signal }) {
    const unreferenced = await findUnreferenced(db);
    let files = 0;
    const requests = await inBatches(signal, BATCH, async () => {
      const { count, storageKeys } = await db.transaction(async (tx) => {
        const abandoned = await tx
          .select({ id: emailVerifications.id, slipId: emailVerifications.depositSlipFileId })
          .from(emailVerifications)
          .where(isAbandoned)
          .orderBy(emailVerifications.id)
          .limit(BATCH)
          .for('update', { skipLocked: true });
        if (abandoned.length === 0) return { count: 0, storageKeys: [] };
        await tx.delete(emailVerifications).where(
          inArray(
            emailVerifications.id,
            abandoned.map(({ id }) => id),
          ),
        );
        const slipIds = abandoned.flatMap(({ slipId }) => (slipId ? [slipId] : []));
        return {
          count: abandoned.length,
          storageKeys: await deleteUnreferencedFiles(tx, slipIds, unreferenced),
        };
      });
      for (const storageKey of storageKeys) await storedFiles.deleteStored({ storageKey });
      files += storageKeys.length;
      return count;
    });
    return { details: { requests, files } };
  },
});
