import type { Removal } from '@tew-resident/shared/schemas/fields';
import { eq, getTableName, type SQL, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import type {
  amenities,
  dormImages,
  moveInFees,
  nearbyPlaces,
  roomTags,
  roomTypes,
} from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { recordAudit, fieldsOf } from '../audit/log';

/**
 * The lists an admin keeps in an order of their own: room types, tags, amenities, fees, nearby
 * places and hero images. Adding, removing and reordering take turns per list, so an order always
 * holds every item and a new item always comes last.
 */
type ListTable =
  | typeof roomTypes
  | typeof roomTags
  | typeof amenities
  | typeof moveInFees
  | typeof nearbyPlaces
  | typeof dormImages;

/** Takes the turn of this list until the transaction ends. Call it before locking any row. */
export async function lockList(tx: Transaction, table: ListTable): Promise<void> {
  const lock = `list:${getTableName(table)}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
}

/** The `sort_order` after the last item. */
export const atEnd = (table: ListTable): SQL<number> =>
  sql<number>`(SELECT coalesce(max(sort_order) + 1, 0) FROM ${table})`;

/** Throws LIST_CHANGED unless `ids`, in any order, are exactly these items. */
export function assertWholeList(items: readonly { id: string }[], ids: readonly string[]): void {
  const wanted = new Set(ids);
  if (wanted.size === items.length && items.every(({ id }) => wanted.has(id))) return;
  throw new DomainError('LIST_CHANGED', 'รายการมีการเปลี่ยนแปลง กรุณาโหลดหน้านี้ใหม่แล้วจัดลำดับอีกครั้ง');
}

/** Puts the whole list in this order. 409 LIST_CHANGED unless `ids` are exactly its items. */
export async function reorderList(
  tx: Transaction,
  table: ListTable,
  ids: readonly string[],
): Promise<void> {
  await lockList(tx, table);
  assertWholeList(await tx.select({ id: table.id }).from(table), ids);
  await tx.execute(sql`
    UPDATE ${table} AS item SET sort_order = wanted.position - 1, updated_at = now()
    FROM unnest(${sql.param([...ids])}::uuid[]) WITH ORDINALITY AS wanted (id, position)
    WHERE item.id = wanted.id AND item.sort_order <> wanted.position - 1`);
}

export interface AdminList<New, Changes, Item> {
  list(): Promise<Item[]>;
  create(adminId: string, item: New): Promise<Item>;
  update(adminId: string, id: string, changes: Changes): Promise<Item>;
  remove(adminId: string, id: string): Promise<Removal>;
  reorder(adminId: string, ids: readonly string[]): Promise<Item[]>;
}

export interface Removed extends Removal {
  /** False when the item was archived already. */
  isChange?: boolean;
  /** For files, which a rollback could not bring back. */
  afterCommit?: () => Promise<void>;
}

export interface AdminListOptions<New, Changes, Item> {
  /** For the audit log: `room_tag` gives `ROOM_TAG_CREATED` and so on. */
  entity: string;
  table: ListTable;
  /** In the order of the site; only the one with `id` when it is given. */
  read: (db: Queryable, id?: string) => Promise<Item[]>;
  /** Returns the id of the new row. */
  insert: (tx: Transaction, item: New, sortOrder: SQL<number>) => Promise<{ id: string }[]>;
  /** Changes what is not undefined. Returns nothing when there is no such row. */
  update: (tx: Transaction, id: string, changes: Changes) => Promise<{ id: string }[]>;
  /** Null when there is no such row. By default the row is deleted. */
  remove?: (tx: Transaction, id: string) => Promise<Removed | null>;
  /** Turns a constraint violation of insert or update into a DomainError. */
  toDomainError?: (error: unknown) => unknown;
}

/** Every change is one transaction with its audit row. */
export function createAdminList<New extends object, Changes extends object, Item>(
  db: Database,
  {
    entity,
    table,
    read,
    insert,
    update,
    remove,
    toDomainError,
  }: AdminListOptions<New, Changes, Item>,
): AdminList<New, Changes, Item> {
  const action = (what: string) => `${entity.toUpperCase()}_${what}`;
  const readOne = async (tx: Transaction, id: string) => orNotFound((await read(tx, id))[0]);
  const deleteRow = async (tx: Transaction, id: string): Promise<Removed | null> => {
    const deleted = await tx.delete(table).where(eq(table.id, id)).returning({ id: table.id });
    return deleted.length > 0 ? { result: 'DELETED' } : null;
  };

  async function save(run: (tx: Transaction) => Promise<Item>): Promise<Item> {
    try {
      return await db.transaction(run);
    } catch (error) {
      throw toDomainError?.(error) ?? error;
    }
  }

  return {
    list: () => read(db),

    create: (adminId, item) =>
      save(async (tx) => {
        await lockList(tx, table);
        const [row] = await insert(tx, item, atEnd(table));
        if (!row) throw new Error(`insert into ${getTableName(table)} returned no row`);
        const entry = { action: action('CREATED'), entity, entityId: row.id };
        await recordAudit(tx, { kind: 'ADMIN', userId: adminId }, entry);
        return readOne(tx, row.id);
      }),

    update: (adminId, id, changes) =>
      save(async (tx) => {
        orNotFound((await update(tx, id, changes))[0]);
        const data = { fields: fieldsOf(changes) };
        const entry = { action: action('UPDATED'), entity, entityId: id, data };
        await recordAudit(tx, { kind: 'ADMIN', userId: adminId }, entry);
        return readOne(tx, id);
      }),

    async remove(adminId, id) {
      const { result, afterCommit } = await db.transaction(async (tx) => {
        await lockList(tx, table);
        const removed = orNotFound(await (remove ?? deleteRow)(tx, id));
        if (removed.isChange !== false) {
          const entry = { action: action(removed.result), entity, entityId: id };
          await recordAudit(tx, { kind: 'ADMIN', userId: adminId }, entry);
        }
        return removed;
      });
      await afterCommit?.();
      return { result };
    },

    async reorder(adminId, ids) {
      return db.transaction(async (tx) => {
        await reorderList(tx, table, ids);
        const entry = { action: action('REORDERED'), entity };
        await recordAudit(tx, { kind: 'ADMIN', userId: adminId }, entry);
        return read(tx);
      });
    },
  };
}
