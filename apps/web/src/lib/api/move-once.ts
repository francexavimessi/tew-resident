import { ApiError } from './error';
import { sendOnce } from './send-once';

const UNSURE = 'การเชื่อมต่อขัดข้อง กรุณาตรวจสถานะล่าสุดก่อนทำซ้ำ';
/** Somebody else was there first. */
export const CHANGED = 'รายการนี้เปลี่ยนไปแล้วระหว่างนี้ กรุณาดูข้อมูลล่าสุด';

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

interface Sending<Item> {
  /** The request that makes the change and answers with the item. */
  send: () => Promise<Item>;
  /** Reads the item again. */
  read: () => Promise<Item>;
}

export interface Change<Item> extends Sending<Item> {
  /** The item is as it was before the change. */
  isBefore: (item: Item) => boolean;
  /** The change is there. */
  isDone: (item: Item) => boolean;
}

/**
 * Changes an item once: without an answer it reads the item before it says anything. Throws an
 * error that the person can do something about where they are, such as a field that is wrong.
 */
export async function changeOnce<Item>({
  send,
  read,
  isBefore,
  isDone,
}: Change<Item>): Promise<Moved<Item>> {
  try {
    const item = await sendOnce(send, async () => {
      const now = await read();
      return isBefore(now) ? undefined : now;
    });
    return isDone(item) ? { item } : { conflict: CHANGED };
  } catch (error) {
    const conflict = conflictOf(error);
    if (conflict === null) throw error;
    return { conflict };
  }
}

export interface Move<Item> extends Sending<Item> {
  from: string;
  to: string;
}

/** Moves an item from one status to another, once. The API refuses a second time. */
export const moveOnce = <Item extends { status: string }>({
  from,
  to,
  ...sending
}: Move<Item>): Promise<Moved<Item>> =>
  changeOnce({
    ...sending,
    isBefore: ({ status }) => status === from,
    isDone: ({ status }) => status === to,
  });
