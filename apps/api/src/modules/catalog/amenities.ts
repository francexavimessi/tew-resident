import type { Amenity, AmenityChanges, NewAmenity } from '@tew-resident/shared/schemas/catalog';
import { asc, eq, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { amenities } from '../../db/schema';
import { type AdminList, createAdminList } from './admin-list';
import { duplicateCode } from './duplicate-code';

/** Amenities. Deleting one takes it off every room and room type (ON DELETE CASCADE). */
export function createAmenityList(db: Database): AdminList<NewAmenity, AmenityChanges, Amenity> {
  return createAdminList<NewAmenity, AmenityChanges, Amenity>(db, {
    entity: 'amenity',
    table: amenities,
    read: (queryable, id) =>
      queryable
        .select({
          id: amenities.id,
          code: amenities.code,
          label: amenities.labelTh,
          icon: amenities.icon,
        })
        .from(amenities)
        .where(id === undefined ? undefined : eq(amenities.id, id))
        .orderBy(asc(amenities.sortOrder), asc(amenities.code)),
    insert: (tx, { code, label, icon }, sortOrder) =>
      tx
        .insert(amenities)
        .values({ code, labelTh: label, icon, sortOrder })
        .returning({ id: amenities.id }),
    update: (tx, id, { code, label, icon }) =>
      tx
        .update(amenities)
        .set({ code, labelTh: label, icon, updatedAt: sql`now()` })
        .where(eq(amenities.id, id))
        .returning({ id: amenities.id }),
    toDomainError: (error) => duplicateCode(error, 'amenities_code_uq'),
  });
}
