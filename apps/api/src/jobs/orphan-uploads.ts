import { createHash } from 'node:crypto';

import { inArray, sql } from 'drizzle-orm';

import type { Queryable } from '../db/client';
import { files, settings } from '../db/schema';
import { fileKind } from '../db/schema/enums';
import type { StorageDriver, StoredGroup } from '../storage/driver';
import { type FileKind, storageKeyFor } from '../storage/uploads';

/**
 * Uploads in storage without a row in `files`: what is left when deleting failed, or when the
 * process ended between storing and recording. There are few of these. If there seem to be many, the
 * folder and the database do not belong together (DATABASE_URL names a new or an older database,
 * UPLOADS_DIR the folder of another), and deleting would destroy pictures that are in use there.
 *
 * So nothing is deleted unless all of this holds (`reasonToKeep`):
 *   1. No other database uses this folder. Each one leaves its mark under `databases/` before it
 *      looks for the first time, and a second mark stops both of them. A copy or a restored backup
 *      is another database too: it does not know what was uploaded since.
 *   2. No upload without a row is older than this database: that one came from an earlier database.
 *   3. Uploads without a row are a small part of all: see MAX_SHARE.
 * It never deletes less than all: any doubt is about the whole folder. Removing `databases/` by hand
 * says that the folder belongs to the database that looks next; 2 and 3 still apply.
 *
 * Rows of `files` that nothing refers to need none of this: this database made those files.
 */

export const DATABASE_MARKS = 'databases';

/** An upload is stored first and recorded seconds later. It is not looked at before this age. */
export const MIN_AGE_MS = 24 * 60 * 60_000;

/** The largest part of all uploads that may be without a row... */
const MAX_SHARE = 0.1;
/** ...or this many, in a small folder, if at least as many have a row. */
const FEW = 5;

export type ReasonToKeep = 'another-database' | 'older-than-database' | 'too-many';

export interface OrphanUploads {
  /** Storage keys to delete: all that have no row, or none. */
  orphans: string[];
  /** Why uploads without a row are kept, and how many. */
  kept: { reason: ReasonToKeep; count: number } | null;
}

export function reasonToKeep({
  isShared,
  databaseSince,
  known,
  orphans,
}: {
  isShared: boolean;
  databaseSince: Date;
  /** How many uploads have a row. */
  known: number;
  /** Not empty. */
  orphans: readonly StoredGroup[];
}): ReasonToKeep | null {
  if (isShared) return 'another-database';
  if (orphans.some(({ modifiedAt }) => modifiedAt < databaseSince)) return 'older-than-database';
  const allowed = Math.max((known + orphans.length) * MAX_SHARE, Math.min(FEW, known));
  return orphans.length > allowed ? 'too-many' : null;
}

interface Identity {
  /** Not a secret, and says nothing about the server. */
  mark: string;
  /** When migration 0000 made the settings row, which stays for good, also in a dump. */
  since: Date;
}

/**
 * Different for every database, also for copies of one: the server, the database on it, and the
 * settings row.
 */
async function identify(db: Queryable): Promise<Identity> {
  const [row] = await db
    .select({
      since: settings.createdAt,
      identity: sql<string>`concat_ws('/',
        (SELECT system_identifier FROM pg_control_system()),
        (SELECT oid FROM pg_database WHERE datname = current_database()),
        extract(epoch FROM ${settings.createdAt}))`,
    })
    .from(settings);
  if (!row) throw new Error('the database has no settings row');
  const hash = createHash('sha256').update(row.identity).digest('hex');
  return { mark: `${DATABASE_MARKS}/${hash.slice(0, 32)}`, since: row.since };
}

/** Leaves the mark of this database. Returns whether there is one of another. */
async function markFolder(storage: StorageDriver, mark: string): Promise<boolean> {
  const marks = await storage.list(DATABASE_MARKS);
  if (!marks.includes(mark)) {
    await storage.put(mark, Buffer.from('A database uses this folder: jobs/orphan-uploads.ts\n'));
  }
  return marks.some((other) => other !== mark);
}

/** Only what the upload pipeline stores (`<kind>/<id[0..2]>/<id>`); anything else is not ours. */
async function listUploads(storage: StorageDriver): Promise<StoredGroup[]> {
  const perKind = async (kind: FileKind) =>
    (await storage.listGroups(kind.toLowerCase())).filter(({ prefix }) => {
      const id = prefix.slice(prefix.lastIndexOf('/') + 1);
      return /^[0-9a-f-]{36}$/.test(id) && prefix === storageKeyFor(kind, id);
    });
  const found: StoredGroup[] = [];
  for (const kind of fileKind.enumValues) found.push(...(await perKind(kind)));
  return found;
}

const QUERY_SIZE = 1000;

async function findKnown(db: Queryable, keys: readonly string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (let start = 0; start < keys.length; start += QUERY_SIZE) {
    const rows = await db
      .select({ storageKey: files.storageKey })
      .from(files)
      .where(inArray(files.storageKey, keys.slice(start, start + QUERY_SIZE)));
    for (const { storageKey } of rows) known.add(storageKey);
  }
  return known;
}

export async function findOrphanUploads(
  db: Queryable,
  storage: StorageDriver,
  /** By the clock that dates the stored files. */
  now: Date = new Date(),
): Promise<OrphanUploads> {
  const { mark, since } = await identify(db);
  const isShared = await markFolder(storage, mark);
  // The folder first: an upload that is recorded after this is not in the list.
  const uploads = await listUploads(storage);
  const known = await findKnown(
    db,
    uploads.map(({ prefix }) => prefix),
  );
  const oldest = now.getTime() - MIN_AGE_MS;
  const orphans = uploads.filter(
    ({ prefix, modifiedAt }) => !known.has(prefix) && modifiedAt.getTime() < oldest,
  );
  if (orphans.length === 0) return { orphans: [], kept: null };
  const reason = reasonToKeep({ isShared, databaseSince: since, known: known.size, orphans });
  if (reason) return { orphans: [], kept: { reason, count: orphans.length } };
  return { orphans: orphans.map(({ prefix }) => prefix), kept: null };
}
