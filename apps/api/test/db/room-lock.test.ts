import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { lockRoom } from '../../src/db/room-lock';
import { catchPgError, PG_ERROR, useTestDb } from '../db';
import { createRoom } from '../factories';

const t = useTestDb();

/** Tries to lock `roomId` in a second transaction, giving up after 200 ms. */
function lockFromAnotherTransaction(roomId: string) {
  return t.db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '200ms'`);
    return lockRoom(tx, roomId);
  });
}

describe('lockRoom', () => {
  it('returns true for an existing room and false for an unknown one', async () => {
    const room = await createRoom(t.db);
    await t.db.transaction(async (tx) => {
      expect(await lockRoom(tx, room.id)).toBe(true);
      expect(await lockRoom(tx, randomUUID())).toBe(false);
    });
  });

  it('makes another transaction on the same room wait until the first one ends', async () => {
    const room = await createRoom(t.db);

    await t.db.transaction(async (tx) => {
      await lockRoom(tx, room.id);
      const error = await catchPgError(lockFromAnotherTransaction(room.id));
      expect(error.code).toBe(PG_ERROR.LOCK_NOT_AVAILABLE);
    });

    await expect(lockFromAnotherTransaction(room.id)).resolves.toBe(true);
  });

  it('does not block transactions on other rooms', async () => {
    const [first, second] = [await createRoom(t.db), await createRoom(t.db)];

    await t.db.transaction(async (tx) => {
      await lockRoom(tx, first.id);
      await expect(lockFromAnotherTransaction(second.id)).resolves.toBe(true);
    });
  });
});
