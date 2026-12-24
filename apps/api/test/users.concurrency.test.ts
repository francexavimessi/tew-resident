import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type Database, type DbConnection } from '../src/db/client';
import { users } from '../src/db/schema';
import type { SessionUser } from '../src/modules/auth/session';
import { createUsersService, type UsersService } from '../src/modules/users/service';
import { useTestDb } from './db';
import { holdOpen, outcomeOf, releaseHeld, untilWaiting } from './domain';
import { createAdmin, createUser, type User } from './factories';
import { TEST_HMAC_KEY } from './mail-capture';

/**
 * Accounts are locked in the order of db/lock-order.ts (8). Each test holds the first account that
 * both changes need until both wait, one after the other, so a wrong order always ends in 40P01.
 */
const t = useTestDb();
let connection: DbConnection;
let db: Database;
let service: UsersService;
beforeAll(() => {
  connection = createDb(t.url, { max: 6, applicationName: 'tew-resident-test-race' });
  db = connection.db;
  service = createUsersService({ db, hmacKey: TEST_HMAC_KEY });
});
afterAll(() => connection.close());
afterEach(releaseHeld);

const as = ({ id }: User) => ({ id, sessionId: 'a'.repeat(64) }) as SessionUser;
const rename = (actor: User, target: User, fullName: string) => () =>
  service.update(as(actor), target.id, { fullName });
const close = (actor: User, target: User) => () =>
  service.update(as(actor), target.id, { isActive: false });
const reset = (actor: User, target: User) => () => service.resetPassword(as(actor), target.id);

const byId = (accounts: User[]) => accounts.sort((a, b) => (a.id < b.id ? -1 : 1));
const admins = async (count: number) => {
  const made: User[] = [];
  for (let n = 0; n < count; n += 1) made.push(await createAdmin(t.db));
  return byId(made) as [User, User, ...User[]];
};

/** Starts the changes in this order while `held` is locked, each once the one before waits. */
async function inTurn(held: User[], changes: (() => Promise<unknown>)[]): Promise<string[]> {
  const holder = await holdOpen(db, async (tx) => {
    for (const { id } of held) {
      await tx.select().from(users).where(eq(users.id, id)).for('update');
    }
  });
  const outcomes: Promise<string>[] = [];
  for (const change of changes) {
    const outcome = outcomeOf(change());
    outcome.catch(() => undefined); // Awaited below, unless the wait fails first.
    outcomes.push(outcome);
    await untilWaiting(t.pool, outcomes.length);
  }
  await holder.commit();
  return Promise.all(outcomes);
}

describe('two changes of accounts at once wait for each other in turn', () => {
  it('an admin saves the own account twice', async () => {
    const [me] = await admins(1);
    const outcomes = await inTurn([me], [rename(me, me, 'หนึ่ง'), rename(me, me, 'สอง')]);
    expect(outcomes).toEqual(['ok', 'ok']);
  });

  it('two admins change each other', async () => {
    const [a, b] = await admins(2);
    expect(await inTurn([a, b], [rename(a, b, 'ข'), rename(b, a, 'ก')])).toEqual(['ok', 'ok']);
    expect(await inTurn([a, b], [reset(a, b), reset(b, a)])).toEqual(['ok', 'ok']);
    expect(await inTurn([a, b], [reset(b, a), rename(a, b, 'ค')])).toEqual(['ok', 'ok']);
  });

  it('an admin is closed while the later one of two changes the earlier', async () => {
    const [first, second, third] = (await admins(3)) as [User, User, User];
    const changes = [close(second, third), rename(second, first, 'ก')];
    expect(await inTurn([first], changes)).toEqual(['ok', 'ok']);
  });

  it('a closed admin is closed again while somebody changes the account', async () => {
    const [closed, admin] = await admins(2);
    await t.db.update(users).set({ isActive: false }).where(eq(users.id, closed.id));
    const changes = [rename(admin, closed, 'ก'), close(admin, closed)];
    expect(await inTurn([closed], changes)).toEqual(['ok', 'ok']);
  });

  it('a resident comes after the admins, whatever the ids are', async () => {
    const [admin] = await admins(1);
    const resident = await createUser(t.db, { id: '00000000-0000-4000-8000-000000000001' });
    const changes = [close(admin, resident), rename(admin, resident, 'ก')];
    expect(await inTurn([admin], changes)).toEqual(['ok', 'ok']);
    expect(await inTurn([admin], [close(admin, resident), reset(admin, resident)])).toEqual([
      'ok',
      'INVALID_TRANSITION',
    ]);
  });
});
