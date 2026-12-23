import type { NewRoomTag, RoomTag, RoomTagChanges } from '@tew-resident/shared/schemas/catalog';
import { asc, count, eq, isNotNull, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { roomTagAssignments, roomTags } from '../../db/schema';
import { type AdminList, createAdminList } from './admin-list';

/** Highlight tags such as "ห้องมุม". A tag that rooms have is archived instead of deleted. */
export function createRoomTagList(db: Database): AdminList<NewRoomTag, RoomTagChanges, RoomTag> {
  return createAdminList<NewRoomTag, RoomTagChanges, RoomTag>(db, {
    entity: 'room_tag',
    table: roomTags,
    read: (queryable, id) =>
      queryable
        .select({
          id: roomTags.id,
          label: roomTags.labelTh,
          archived: sql<boolean>`${isNotNull(roomTags.archivedAt)}`,
          roomCount: count(roomTagAssignments.roomId),
        })
        .from(roomTags)
        .leftJoin(roomTagAssignments, eq(roomTagAssignments.tagId, roomTags.id))
        .where(id === undefined ? undefined : eq(roomTags.id, id))
        .groupBy(roomTags.id)
        .orderBy(asc(roomTags.sortOrder), asc(roomTags.labelTh), asc(roomTags.id)),
    insert: (tx, { label }, sortOrder) =>
      tx.insert(roomTags).values({ labelTh: label, sortOrder }).returning({ id: roomTags.id }),
    update: (tx, id, { label, archived }) =>
      tx
        .update(roomTags)
        .set({
          labelTh: label,
          archivedAt: archived === false ? null : undefined,
          updatedAt: sql`now()`,
        })
        .where(eq(roomTags.id, id))
        .returning({ id: roomTags.id }),
    async remove(tx, id) {
      // A room that gets the tag needs this row too (foreign key): it is seen below, or it waits
      // and then finds the tag archived or gone. Deleting would take the tag off its rooms.
      const [tag] = await tx
        .select({ archivedAt: roomTags.archivedAt })
        .from(roomTags)
        .where(eq(roomTags.id, id))
        .for('update');
      if (!tag) return null;
      const [used] = await tx
        .select({ roomId: roomTagAssignments.roomId })
        .from(roomTagAssignments)
        .where(eq(roomTagAssignments.tagId, id))
        .limit(1);
      if (!used) {
        await tx.delete(roomTags).where(eq(roomTags.id, id));
        return { result: 'DELETED' };
      }
      if (tag.archivedAt === null) {
        await tx
          .update(roomTags)
          .set({ archivedAt: sql`now()` })
          .where(eq(roomTags.id, id));
      }
      return { result: 'ARCHIVED', isChange: tag.archivedAt === null };
    },
  });
}
