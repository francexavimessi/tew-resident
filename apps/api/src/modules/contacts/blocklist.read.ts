import type {
  BlocklistItem,
  BlocklistPage,
  BlocklistQuery,
} from '@tew-resident/shared/schemas/contacts';
import { desc, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Queryable } from '../../db/client';
import { blocklistEntries, users } from '../../db/schema';
import { orNotFound } from '../../http/errors';

const blockers = alias(users, 'blockers');
const removers = alias(users, 'removers');

function selectEntries(db: Queryable, where: SQL | undefined) {
  return db
    .select({
      id: blocklistEntries.id,
      kind: blocklistEntries.kind,
      value: blocklistEntries.value,
      reason: blocklistEntries.reason,
      createdAt: blocklistEntries.createdAt,
      createdBy: { id: blockers.id, fullName: blockers.fullName },
      removedAt: blocklistEntries.removedAt,
      removedBy: { id: removers.id, fullName: removers.fullName },
      removeReason: blocklistEntries.removeReason,
    })
    .from(blocklistEntries)
    .innerJoin(blockers, eq(blockers.id, blocklistEntries.createdBy))
    .leftJoin(removers, eq(removers.id, blocklistEntries.removedBy))
    .where(where)
    .orderBy(desc(blocklistEntries.createdAt), desc(blocklistEntries.id));
}

type Row = Awaited<ReturnType<typeof selectEntries>>[number];

const toItem = (row: Row): BlocklistItem => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  removedAt: row.removedAt?.toISOString() ?? null,
});

const { removedAt } = blocklistEntries;
const WITH_STATUS = { ACTIVE: isNull(removedAt), REMOVED: isNotNull(removedAt) } as const;

export async function listBlocklist(
  db: Queryable,
  { status, page, pageSize }: BlocklistQuery,
): Promise<BlocklistPage> {
  const where = status && WITH_STATUS[status];
  const [rows, total] = await Promise.all([
    selectEntries(db, where)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(blocklistEntries, where),
  ]);
  return { items: rows.map(toItem), page, pageSize, total };
}

/** Throws NOT_FOUND. */
export const readBlocklistEntry = async (db: Queryable, id: string): Promise<BlocklistItem> =>
  toItem(orNotFound((await selectEntries(db, eq(blocklistEntries.id, id)))[0]));
