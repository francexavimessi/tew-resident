import type { Queryable } from '../src/db/client';
import { findInvariantViolations } from '../src/jobs/invariant-check';

export { findInvariantViolations };

/** Throws, listing every broken invariant, unless the data is consistent. */
export async function assertInvariants(db: Queryable): Promise<void> {
  const violations = await findInvariantViolations(db);
  if (violations.length === 0) return;
  const lines = violations.map(
    ({ invariant, description, ids }) => `- ${invariant}: ${description} (${ids.join(', ')})`,
  );
  throw new Error(`Invariants broken:\n${lines.join('\n')}`);
}
