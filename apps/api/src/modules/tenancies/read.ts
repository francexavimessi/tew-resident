import type {
  TenanciesPage,
  TenanciesQuery,
  TenancyDetail,
} from '@tew-resident/shared/schemas/tenancies';
import { desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Queryable } from '../../db/client';
import { rooms, tenancies, users } from '../../db/schema';
import { orNotFound } from '../../http/errors';

const itemColumns = {
  id: tenancies.id,
  status: tenancies.status,
  roomNumber: rooms.number,
  resident: {
    id: users.id,
    fullName: users.fullName,
    email: users.email,
    phone: users.phone,
  },
  startDate: tenancies.startDate,
  endDate: tenancies.endDate,
  monthlyRentSatang: tenancies.monthlyRentSatang,
  depositSatang: tenancies.depositSatang,
};

export async function listTenancies(
  db: Queryable,
  { status, page, pageSize }: TenanciesQuery,
): Promise<TenanciesPage> {
  const where = status && eq(tenancies.status, status);
  const [items, total] = await Promise.all([
    db
      .select(itemColumns)
      .from(tenancies)
      .innerJoin(rooms, eq(rooms.id, tenancies.roomId))
      .innerJoin(users, eq(users.id, tenancies.userId))
      .where(where)
      .orderBy(desc(tenancies.startDate), desc(tenancies.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.$count(tenancies, where),
  ]);
  return { items, page, pageSize, total };
}

const enders = alias(users, 'enders');

/** Throws NOT_FOUND. */
export async function readTenancy(db: Queryable, id: string): Promise<TenancyDetail> {
  const [found] = await db
    .select({
      ...itemColumns,
      startWaterReading: tenancies.startWaterReading,
      startElectricReading: tenancies.startElectricReading,
      bookingId: tenancies.bookingId,
      endedBy: { id: enders.id, fullName: enders.fullName },
      createdAt: tenancies.createdAt,
    })
    .from(tenancies)
    .innerJoin(rooms, eq(rooms.id, tenancies.roomId))
    .innerJoin(users, eq(users.id, tenancies.userId))
    .leftJoin(enders, eq(enders.id, tenancies.endedBy))
    .where(eq(tenancies.id, id));
  const tenancy = orNotFound(found);
  return { ...tenancy, createdAt: tenancy.createdAt.toISOString() };
}
