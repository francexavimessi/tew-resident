import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { primaryId, timestamps } from './columns';
import { bookings } from './bookings';
import { tenancyStatus } from './enums';
import { rooms } from './rooms';
import { users } from './users';

/**
 * Tenancies (contracts). A room and a user each have at most one ACTIVE tenancy (R3). Rent and
 * deposit are snapshots taken at check-in. An ENDED tenancy has an end date, and only then.
 */
export const tenancies = pgTable(
  'tenancies',
  {
    id: primaryId(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** The booking that was checked in. NULL for tenancies entered without one. */
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'restrict' }),
    status: tenancyStatus('status').notNull().default('ACTIVE'),
    /** Business dates in Asia/Bangkok. */
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    monthlyRentSatang: integer('monthly_rent_satang').notNull(),
    depositSatang: integer('deposit_satang').notNull(),
    /** Meter readings at check-in, so the first bill can be computed. */
    startWaterReading: integer('start_water_reading').notNull(),
    startElectricReading: integer('start_electric_reading').notNull(),
    endedBy: uuid('ended_by').references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('tenancies_one_active_per_room_uq')
      .on(t.roomId)
      .where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex('tenancies_one_active_per_user_uq')
      .on(t.userId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index('tenancies_room_id_idx').on(t.roomId),
    uniqueIndex('tenancies_booking_uq').on(t.bookingId),
    check(
      'tenancies_end_date_status_ck',
      sql`(${t.status} = 'ENDED') = (${t.endDate} IS NOT NULL)`,
    ),
    check('tenancies_dates_ck', sql`${t.endDate} >= ${t.startDate}`),
    check('tenancies_monthly_rent_satang_ck', sql`${t.monthlyRentSatang} >= 0`),
    check('tenancies_deposit_satang_ck', sql`${t.depositSatang} >= 0`),
    check(
      'tenancies_start_readings_ck',
      sql`${t.startWaterReading} >= 0 AND ${t.startElectricReading} >= 0`,
    ),
  ],
);
