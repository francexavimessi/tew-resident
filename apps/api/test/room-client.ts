import type { AdminFloorPlan, AdminRoom, RemovalReport } from '@tew-resident/shared/schemas/rooms';
import type { PublicRooms } from '@tew-resident/shared/schemas/public';

import type { AdminApi } from './admin-client';
import type { TestDb } from './db';
import { createFloor, createRoomType } from './factories';

/** Helpers of the tests of the back office of rooms (T25). */

export const UNKNOWN = '00000000-0000-4000-8000-000000000000';

export const roomClient = (client: AdminApi) => ({
  read: (id: string) => client.ok<AdminRoom>('GET', `/api/admin/rooms/${id}`),
  create: (body: object) => client.ok<AdminRoom>('POST', '/api/admin/rooms', body),
  patch: (id: string, body: object) => client.send('PATCH', `/api/admin/rooms/${id}`, body),
  remove: (roomIds: string[], dryRun = false) =>
    client.send('POST', '/api/admin/rooms/remove', { roomIds, dryRun }),
  removeFloors: (floorIds: string[], dryRun = false) =>
    client.send('POST', '/api/admin/floors/remove', { floorIds, dryRun }),
  restore: (id: string) => client.send('POST', `/api/admin/rooms/${id}/restore`),
  floorPlan: () => client.ok<AdminFloorPlan>('GET', '/api/admin/floor-plan'),
  site: () => client.ok<PublicRooms>('GET', '/api/public/rooms'),
});

/** A floor, a type and the body of a new room on it. */
export async function newRoomBody(t: TestDb, overrides: object = {}) {
  const floor = await createFloor(t.db, { number: 3, label: 'ชั้น 3' });
  const type = await createRoomType(t.db, { nameTh: 'แอร์' });
  const body = {
    floorId: floor.id,
    number: '301',
    roomTypeId: type.id,
    sizeSqm: 24.5,
    rentSatang: 450_000,
    depositSatang: 900_000,
    ...overrides,
  };
  return { floor, type, body };
}

export const reportOf = (res: { json<T>(): T }) => res.json<{ data: RemovalReport }>().data;
export const resultsOf = (report: RemovalReport) =>
  Object.fromEntries(report.rooms.map(({ number, result }) => [number, result]));
