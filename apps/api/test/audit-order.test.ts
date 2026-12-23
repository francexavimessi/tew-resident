import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { auditLogs } from '../src/db/schema';
import { useAdminApi } from './admin-client';
import { useTestDb } from './db';
import { audits } from './domain';

const t = useTestDb();
const client = useAdminApi(t);

it('the audit helpers list rows as they were written, also when the clock steps back', async () => {
  const entityId = randomUUID();
  const actions = ['FIRST', 'SECOND', 'THIRD', 'FOURTH'];
  for (const [index, action] of actions.entries()) {
    await t.db.insert(auditLogs).values({
      actorKind: 'SYSTEM',
      action,
      entity: 'booking',
      entityId,
      createdAt: sql`now() - make_interval(secs => ${index * 0.1})`,
    });
  }
  // Two in one transaction have the same time.
  await t.db.transaction(async (tx) => {
    for (const action of ['FIFTH', 'SIXTH']) {
      await tx
        .insert(auditLogs)
        .values({ actorKind: 'SYSTEM', action, entity: 'booking', entityId });
    }
  });
  const expected = [...actions, 'FIFTH', 'SIXTH'];
  expect((await audits(t.db, entityId)).map(({ action }) => action)).toEqual(expected);
  expect((await client.audit()).map(({ action }) => action)).toEqual(expected);
});
