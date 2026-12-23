import { ApiError } from './error';
import { sendOnce } from './send-once';

const UNSURE = 'การเชื่อมต่อขัดข้อง กรุณาตรวจสถานะล่าสุดก่อนทำซ้ำ';
const CHANGED = 'รายการนี้เปลี่ยนสถานะไปแล้วระหว่างนี้ กรุณาดูข้อมูลล่าสุด';

const CONFLICTS = ['INVALID_TRANSITION', 'HOLD_EXPIRED', 'NOT_FOUND'];

/**
 * What to tell when the item is not what the page shows any more, or null for any other error. Read
 * the item again then: sending the same change once more cannot be right.
 */
export function conflictOf(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'UNKNOWN_RESULT') return UNSURE;
  return CONFLICTS.includes(error.code) ? error.message : null;
}

export type Moved<Item> = { item: Item } | { conflict: string };

export interface Move<Item> {
  /** The request that makes the change and answers with the item. */
  send: () => Promise<Item>;
  /** Reads the item again. */
  read: () => Promise<Item>;
  from: string;
  to: string;
}

/**
 * Moves an item from one status to another, once. The API refuses a second time, and so does this:
 * without an answer it reads the item before it says anything. Throws an error that the person can
 * do something about where they are, such as a field that is wrong.
 */
export async function moveOnce<Item extends { status: string }>({
  send,
  read,
  from,
  to,
}: Move<Item>): Promise<Moved<Item>> {
  try {
    const item = await sendOnce(send, async () => {
      const now = await read();
      return now.status === from ? undefined : now;
    });
    return item.status === to ? { item } : { conflict: CHANGED };
  } catch (error) {
    const conflict = conflictOf(error);
    if (conflict === null) throw error;
    return { conflict };
  }
}
