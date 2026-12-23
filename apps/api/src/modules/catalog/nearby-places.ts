import type {
  NearbyPlace,
  NearbyPlaceChanges,
  NewNearbyPlace,
} from '@tew-resident/shared/schemas/catalog';
import { asc, eq, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { nearbyPlaces } from '../../db/schema';
import { type AdminList, createAdminList } from './admin-list';

/** Places near the dorm with their distance (AC-42). */
export function createNearbyPlaceList(
  db: Database,
): AdminList<NewNearbyPlace, NearbyPlaceChanges, NearbyPlace> {
  return createAdminList<NewNearbyPlace, NearbyPlaceChanges, NearbyPlace>(db, {
    entity: 'nearby_place',
    table: nearbyPlaces,
    read: (queryable, id) =>
      queryable
        .select({
          id: nearbyPlaces.id,
          name: nearbyPlaces.nameTh,
          category: nearbyPlaces.category,
          distanceM: nearbyPlaces.distanceM,
          note: nearbyPlaces.note,
        })
        .from(nearbyPlaces)
        .where(id === undefined ? undefined : eq(nearbyPlaces.id, id))
        .orderBy(asc(nearbyPlaces.sortOrder), asc(nearbyPlaces.createdAt), asc(nearbyPlaces.id)),
    insert: (tx, { name, category, distanceM, note }, sortOrder) =>
      tx
        .insert(nearbyPlaces)
        .values({ nameTh: name, category, distanceM, note, sortOrder })
        .returning({ id: nearbyPlaces.id }),
    update: (tx, id, { name, category, distanceM, note }) =>
      tx
        .update(nearbyPlaces)
        .set({ nameTh: name, category, distanceM, note, updatedAt: sql`now()` })
        .where(eq(nearbyPlaces.id, id))
        .returning({ id: nearbyPlaces.id }),
  });
}
