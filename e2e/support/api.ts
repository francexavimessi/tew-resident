import { type APIRequestContext, expect } from '@playwright/test';

import type {
  PublicRoomCard,
  PublicRoomDetail,
  PublicRooms,
  PublicRoomSuggestions,
} from '../../packages/shared/src/schemas/public.ts';

async function data<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.ok(), `GET ${path}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

/** GET /api/public/rooms through the proxy, as the pages see it. */
export function publicRooms(request: APIRequestContext, query = ''): Promise<PublicRooms> {
  return data(request, `/api/public/rooms${query}`);
}

/** GET /api/public/rooms/:number */
export function publicRoom(request: APIRequestContext, number: string): Promise<PublicRoomDetail> {
  return data(request, `/api/public/rooms/${encodeURIComponent(number)}`);
}

/** GET /api/public/room-suggestions */
export function roomSuggestions(
  request: APIRequestContext,
  query = '',
): Promise<PublicRoomSuggestions> {
  return data(request, `/api/public/room-suggestions${query}`);
}

/** Every room of the dorm, top floor first. */
export async function allRooms(request: APIRequestContext): Promise<PublicRoomCard[]> {
  return (await publicRooms(request)).floors.flatMap((floor) => floor.rooms);
}
