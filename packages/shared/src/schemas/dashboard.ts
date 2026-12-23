import { z } from 'zod';

import { floorSchema } from './floors';

/** Contract of GET /api/admin/dashboard (AC-25, T25; bills and repairs follow in T39). */

const count = z.int().min(0);

/** Rooms that are not archived, by their status at this moment. */
export const roomCountsSchema = z
  .object({
    total: count,
    byStatus: z
      .object({ AVAILABLE: count, RESERVED: count, OCCUPIED: count, MAINTENANCE: count })
      .strict(),
  })
  .strict();

export const dashboardSchema = z
  .object({
    rooms: roomCountsSchema,
    /** Occupied rooms of all rooms, 0–100 with at most one decimal; 0 without rooms. */
    occupancyPercent: z.number().min(0).max(100),
    /** Bookings that wait for a decision and still hold their room. */
    pendingBookings: count,
    /** Highest first, floors without rooms too. */
    floors: z.array(floorSchema.extend({ rooms: roomCountsSchema })),
  })
  .strict();

export type RoomCounts = z.output<typeof roomCountsSchema>;
export type Dashboard = z.output<typeof dashboardSchema>;
