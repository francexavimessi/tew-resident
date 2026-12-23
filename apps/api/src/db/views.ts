import { pgView, uuid } from 'drizzle-orm/pg-core';

import { roomStatus } from './schema/enums';

/**
 * Status of every live (not archived) room, computed on read from tenancies, bookings and the
 * maintenance flag, so it can never disagree with them (R3). Precedence: an ACTIVE tenancy
 * (OCCUPIED), then an APPROVED booking or a PENDING one whose hold has not passed by the database
 * clock (RESERVED), then the maintenance flag (MAINTENANCE), else AVAILABLE. Viewings never change
 * it (AC-55).
 *
 * Created by the custom migration drizzle/0001_room_status_view.sql; `.existing()` keeps
 * drizzle-kit from generating it. A change to the view needs a new custom migration.
 */
export const roomStatusView = pgView('room_status_view', {
  roomId: uuid('room_id').notNull(),
  status: roomStatus('status').notNull(),
}).existing();
