import type { Database, Transaction } from './client';

/**
 * Runs queries that all see the database at one moment, so numbers from different queries add up.
 * `now()` stands still too, so a hold is over for all of them or for none.
 */
export const readSnapshot = <Result>(
  db: Database,
  run: (tx: Transaction) => Promise<Result>,
): Promise<Result> =>
  db.transaction(run, { isolationLevel: 'repeatable read', accessMode: 'read only' });
