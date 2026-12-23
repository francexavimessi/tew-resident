import { inArray, type SQL, sql } from 'drizzle-orm';

import type { Queryable, Transaction } from '../db/client';
import { files } from '../db/schema';

/**
 * Deleting rows of `files` that nothing refers to. Some references would be deleted or emptied with
 * the file (ON DELETE CASCADE, SET NULL), so the foreign keys alone do not protect a picture that is
 * in use: it must be certain that there is no reference at all.
 */

interface Reference extends Record<string, unknown> {
  schema: string;
  table: string;
  column: string;
}

/**
 * The condition "no row of any table refers to this file". The tables come from the foreign keys of
 * the database itself, not from a list in the code: a table that a later migration adds counts from
 * the moment it exists, also for a worker of an older release. A test makes sure that every column
 * named like a file id has a foreign key.
 */
export async function findUnreferenced(db: Queryable): Promise<SQL<boolean>> {
  const { rows } = await db.execute<Reference & { columns: number }>(sql`
    SELECT n.nspname AS schema, c.relname AS table, a.attname AS column,
      cardinality(k.conkey) AS columns
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.contype = 'f' AND k.confrelid = 'files'::regclass
    ORDER BY 1, 2, 3`);
  // Rather nothing than a file too many.
  if (rows.length === 0) throw new Error('found no table that refers to files');
  if (rows.some(({ columns }) => columns !== 1)) {
    throw new Error('a reference to files has several columns');
  }
  const unused = rows.map(({ schema, table, column }) => {
    const [from, key] = [
      sql`${sql.identifier(schema)}.${sql.identifier(table)}`,
      sql.identifier(column),
    ];
    return sql`NOT EXISTS (SELECT 1 FROM ${from} AS ref WHERE ref.${key} = ${files.id})`;
  });
  return sql<boolean>`(${sql.join(unused, sql` AND `)})`;
}

/**
 * Deletes those of these rows that nothing refers to and returns their storage keys, for
 * `deleteStored` after the commit. A row that is locked is just being used: it is left alone.
 *
 * First the lock, then the question, in a second statement: a new reference needs a lock on the
 * file too, so from here on there can be none that the answer does not see.
 */
export async function deleteUnreferencedFiles(
  tx: Transaction,
  ids: readonly string[],
  unreferenced: SQL<boolean>,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const locked = await tx
    .select({ id: files.id })
    .from(files)
    .where(inArray(files.id, [...ids]))
    .orderBy(files.id)
    .for('update', { skipLocked: true });
  if (locked.length === 0) return [];
  const deleted = await tx
    .delete(files)
    .where(
      sql`${inArray(
        files.id,
        locked.map(({ id }) => id),
      )} AND ${unreferenced}`,
    )
    .returning({ storageKey: files.storageKey });
  return deleted.map(({ storageKey }) => storageKey);
}
