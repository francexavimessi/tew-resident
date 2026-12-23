import { inArray, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

import type { Database } from '../db/client';
import {
  bookerSessions,
  emailVerifications,
  files,
  notificationDeliveries,
  notifications,
  outboxEvents,
  passwordTokens,
  rateEvents,
  sessions,
} from '../db/schema';
import type { FilesService } from '../modules/files/service';
import type { StorageDriver } from '../storage/driver';
import { BATCH_SIZE, inBatches } from './batches';
import { deleteUnreferencedFiles, findUnreferenced } from './delete-files';
import type { JobContext, LockedJob } from './job';
import { findOrphanUploads } from './orphan-uploads';

/** How long rows are kept (plan T24). `audit_logs` stay: they hold no personal data. */
export const KEEP_DAYS = {
  rateEvents: 30,
  /** After they were used. Unused ones go after a day (verification-sweep.ts). */
  confirmedRequests: 30,
  /** After they were read. */
  notifications: 180,
  /** After the last delivery ended. */
  outboxEvents: 180,
} as const;

/** A file is uploaded before the row that refers to it is saved. */
const UNUSED_FILE_HOURS = 24;
/** Each file has up to seven stored variants. */
const FILE_BATCH = 100;

export interface HousekeepingDeps {
  db: Database;
  storage: StorageDriver;
  storedFiles: Pick<FilesService, 'deleteStored'>;
}

const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`;

/**
 * Deletes the rows that meet `where`, a batch at a time. The condition is checked again on a row
 * that has just changed, and a row that someone holds is left for tomorrow. So nothing waits for
 * anything here, and a session that is extended at this moment stays.
 */
function deleteWhere(db: Database, signal: AbortSignal, table: PgTable, key: PgColumn, where: SQL) {
  return inBatches(signal, BATCH_SIZE, async () => {
    const { rowCount } = await db.execute(sql`
      WITH doomed AS MATERIALIZED (
        SELECT ${key} AS key FROM ${table} WHERE ${where}
        ORDER BY ${key} LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
      )
      DELETE FROM ${table} USING doomed WHERE ${key} = doomed.key`);
    return rowCount ?? 0;
  });
}

/** Events that need nothing more, with their deliveries (ON DELETE CASCADE) and notifications. */
function deleteOldEvents(db: Database, signal: AbortSignal): Promise<number> {
  const old = daysAgo(KEEP_DAYS.outboxEvents);
  return inBatches(signal, BATCH_SIZE, () =>
    db.transaction(async (tx) => {
      const events = await tx
        .select({ id: outboxEvents.id })
        .from(outboxEvents)
        .where(
          sql`${outboxEvents.processedAt} < ${old} AND NOT EXISTS (
            SELECT 1 FROM ${notificationDeliveries}
            WHERE ${notificationDeliveries.eventId} = ${outboxEvents.id}
              AND (${notificationDeliveries.status} = 'PENDING'
                OR ${notificationDeliveries.updatedAt} >= ${old}))`,
        )
        .orderBy(outboxEvents.id)
        .limit(BATCH_SIZE)
        .for('update', { skipLocked: true });
      const ids = events.map(({ id }) => id);
      if (ids.length === 0) return 0;
      await tx.delete(notifications).where(inArray(notifications.eventId, ids));
      await tx.delete(outboxEvents).where(inArray(outboxEvents.id, ids));
      return ids.length;
    }),
  );
}

/** Rows of `files` that nothing refers to, and then what is stored of them (R13). */
async function deleteUnusedFiles(
  { db, storedFiles }: HousekeepingDeps,
  signal: AbortSignal,
): Promise<number> {
  const unreferenced = await findUnreferenced(db);
  let total = 0;
  await inBatches(signal, FILE_BATCH, async () => {
    const storageKeys = await db.transaction(async (tx) => {
      const unused = await tx
        .select({ id: files.id })
        .from(files)
        .where(
          sql`${files.createdAt} < now() - make_interval(hours => ${UNUSED_FILE_HOURS})
            AND ${unreferenced}`,
        )
        .orderBy(files.id)
        .limit(FILE_BATCH);
      return deleteUnreferencedFiles(
        tx,
        unused.map(({ id }) => id),
        unreferenced,
      );
    });
    // Not stopped half way: without their rows only the careful search below would find them.
    for (const storageKey of storageKeys) await storedFiles.deleteStored({ storageKey });
    total += storageKeys.length;
    return storageKeys.length;
  });
  return total;
}

async function deleteOrphanUploads(
  { db, storage, storedFiles }: HousekeepingDeps,
  { signal, log }: Pick<JobContext, 'signal' | 'log'>,
): Promise<number> {
  const { orphans, kept } = await findOrphanUploads(db, storage);
  if (kept) {
    log.warn(
      kept,
      'uploads without a row were kept: the uploads folder may not belong to this database (see README)',
    );
  }
  let deleted = 0;
  for (const storageKey of orphans) {
    if (signal.aborted) break;
    await storedFiles.deleteStored({ storageKey });
    deleted += 1;
  }
  return deleted;
}

/**
 * Deletes what is no longer needed (R13), every night. The parts are independent: one that fails
 * does not keep the others from running, and the job then fails with its error.
 */
export function housekeeping(deps: HousekeepingDeps): LockedJob {
  const { db } = deps;
  const parts: Record<string, (context: JobContext) => Promise<number>> = {
    sessions: ({ signal }) =>
      deleteWhere(db, signal, sessions, sessions.id, sql`${sessions.expiresAt} <= now()`),
    bookerSessions: ({ signal }) =>
      deleteWhere(
        db,
        signal,
        bookerSessions,
        bookerSessions.id,
        sql`${bookerSessions.expiresAt} <= now()`,
      ),
    accountLinks: ({ signal }) =>
      deleteWhere(
        db,
        signal,
        passwordTokens,
        passwordTokens.id,
        sql`${passwordTokens.expiresAt} <= now()`,
      ),
    rateEvents: ({ signal }) =>
      deleteWhere(
        db,
        signal,
        rateEvents,
        rateEvents.id,
        sql`${rateEvents.createdAt} < ${daysAgo(KEEP_DAYS.rateEvents)}`,
      ),
    confirmedRequests: ({ signal }) =>
      deleteWhere(
        db,
        signal,
        emailVerifications,
        emailVerifications.id,
        sql`${emailVerifications.consumedAt} < ${daysAgo(KEEP_DAYS.confirmedRequests)}`,
      ),
    notifications: ({ signal }) =>
      deleteWhere(
        db,
        signal,
        notifications,
        notifications.id,
        sql`${notifications.readAt} < ${daysAgo(KEEP_DAYS.notifications)}`,
      ),
    outboxEvents: ({ signal }) => deleteOldEvents(db, signal),
    // After the rows above, which may have been the last to refer to a file.
    files: ({ signal }) => deleteUnusedFiles(deps, signal),
    orphanUploads: (context) => deleteOrphanUploads(deps, context),
  };
  return {
    name: 'housekeeping',
    command: 'housekeeping',
    schedule: { kind: 'daily', at: '04:00' },
    async run(context) {
      const details: Record<string, number> = {};
      const errors: unknown[] = [];
      for (const [name, run] of Object.entries(parts)) {
        if (context.signal.aborted) break;
        try {
          details[name] = await run(context);
        } catch (error) {
          errors.push(error);
          context.log.error({ err: error, part: name }, 'a part of housekeeping failed');
        }
      }
      if (errors.length > 0) throw errors[0];
      return { details };
    },
  };
}
