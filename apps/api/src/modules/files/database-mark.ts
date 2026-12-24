import { createHash } from 'node:crypto';

import { sql } from 'drizzle-orm';

import type { Queryable } from '../../db/client';
import { settings } from '../../db/schema';
import type { StorageDriver } from '../../storage/driver';

/**
 * Every database that uses an uploads folder leaves its mark in it, before it stores its first
 * upload there and whenever it looks for leftovers. A second mark keeps both of them from deleting
 * what they do not know (jobs/orphan-uploads.ts).
 */
export const DATABASE_MARKS = 'databases';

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

/**
 * Leaves the mark of this database if it is not there, also after somebody removed it. Throws when
 * that fails: then nothing may be stored or deleted either.
 */
export async function markFolder(db: Queryable, storage: StorageDriver): Promise<Identity> {
  const identity = await identify(db);
  if ((await storage.read(identity.mark)) === null) {
    await storage.put(
      identity.mark,
      Buffer.from('A database uses this folder: modules/files/database-mark.ts\n'),
    );
  }
  return identity;
}
