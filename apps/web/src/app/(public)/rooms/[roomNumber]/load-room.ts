import { notFound } from 'next/navigation';

import type { PublicRoomDetail } from '@/lib/api/public-types';
import { getRoom, isNotFound } from '@/lib/api/server';

/**
 * The room for a page under /rooms/[roomNumber], or Next's 404 for a room the API does not know:
 * unknown, archived or a malformed number (all 404 from the API). Other failures reach error.tsx.
 */
export async function loadRoom(roomNumber: string): Promise<PublicRoomDetail> {
  try {
    return await getRoom(roomNumber);
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
}
