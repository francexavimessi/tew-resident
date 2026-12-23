import { type SQL, sql } from 'drizzle-orm';

import type { Queryable } from '../src/db/client';

/**
 * Cross-table rules that single-table constraints cannot express (plan A3, "Invariant"). Domain
 * tests call `assertInvariants(db)` after each scenario. Later phases add their rules here
 * (email verifications, bills). Each query returns the ids that break the rule; reports
 * carry ids only, never contact details.
 */
const INVARIANTS: { name: string; description: string; query: SQL }[] = [
  {
    name: 'room_with_tenancy_and_active_booking',
    description: 'room has an ACTIVE tenancy and an active (PENDING or APPROVED) booking',
    query: sql`
      SELECT DISTINCT t.room_id AS id
      FROM tenancies t
      JOIN bookings b ON b.room_id = t.room_id AND b.status IN ('PENDING', 'APPROVED')
      WHERE t.status = 'ACTIVE'`,
  },
  {
    name: 'tenant_not_active_resident',
    description: 'user with an ACTIVE tenancy is not an active RESIDENT (an ADMIN never has one)',
    query: sql`
      SELECT DISTINCT u.id
      FROM tenancies t
      JOIN users u ON u.id = t.user_id
      WHERE t.status = 'ACTIVE' AND (u.role <> 'RESIDENT' OR NOT u.is_active)`,
  },
  {
    name: 'archived_room_in_use',
    description: 'archived room has an active booking or an ACTIVE tenancy',
    query: sql`
      SELECT r.id
      FROM rooms r
      WHERE r.archived_at IS NOT NULL
        AND (EXISTS (SELECT 1 FROM bookings b
                     WHERE b.room_id = r.id AND b.status IN ('PENDING', 'APPROVED'))
          OR EXISTS (SELECT 1 FROM tenancies t WHERE t.room_id = r.id AND t.status = 'ACTIVE'))`,
  },
  {
    name: 'email_with_several_upcoming_visits',
    description: 'email has more than one REQUESTED or CONFIRMED visit whose slot is not over',
    query: sql`
      SELECT v.id
      FROM (
        SELECT v.id, count(*) OVER (PARTITION BY lower(v.contact_email)) AS upcoming
        FROM visits v
        JOIN visit_slots s ON s.id = v.slot_id
        WHERE v.status IN ('REQUESTED', 'CONFIRMED') AND s.ends_at > now()
      ) v
      WHERE v.upcoming > 1`,
  },
];

export interface InvariantViolation {
  invariant: string;
  description: string;
  ids: string[];
}

export async function findInvariantViolations(db: Queryable): Promise<InvariantViolation[]> {
  const violations: InvariantViolation[] = [];
  for (const { name, description, query } of INVARIANTS) {
    const { rows } = await db.execute<{ id: string }>(query);
    if (rows.length > 0) {
      violations.push({ invariant: name, description, ids: rows.map(({ id }) => id).sort() });
    }
  }
  return violations;
}

/** Throws, listing every broken invariant, unless the data is consistent. */
export async function assertInvariants(db: Queryable): Promise<void> {
  const violations = await findInvariantViolations(db);
  if (violations.length === 0) return;
  const lines = violations.map(
    ({ invariant, description, ids }) => `- ${invariant}: ${description} (${ids.join(', ')})`,
  );
  throw new Error(`Invariants broken:\n${lines.join('\n')}`);
}
