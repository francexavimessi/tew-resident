import { VERIFICATION_LINK_HOURS } from '@tew-resident/shared/booking-rules';
import { type SQL, sql } from 'drizzle-orm';

import type { Database, Queryable } from '../db/client';
import { readSnapshot } from '../db/snapshot';
import type { LockedJob } from './job';

/** The sweep runs every 15 minutes, so an hour after its time a request must be gone. */
const SWEEP_GRACE_HOURS = 1;

/**
 * Cross-table rules that single-table constraints cannot express (plan A3, "Invariant"). The worker
 * checks them every day, and the domain tests after each scenario (test/invariants.ts). Later
 * phases add their rules here (bills). Each query returns the ids that break the rule.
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
  {
    name: 'unconfirmed_request_kept',
    description: 'request whose email was never confirmed was not deleted after a day',
    // As isAbandoned (verification/service.ts), an hour later.
    query: sql`
      SELECT id
      FROM email_verifications
      WHERE consumed_at IS NULL
        AND created_at <= now() - make_interval(hours => ${VERIFICATION_LINK_HOURS + SWEEP_GRACE_HOURS})
        AND coalesce(link_expires_at <= now() - make_interval(hours => ${SWEEP_GRACE_HOURS}), true)`,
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

/** Enough to find the first broken rows; the count tells how many there are. */
const LOGGED_IDS = 5;

/** Looks for data that breaks a rule (R3) and reports it. Changes nothing. */
export const invariantCheck = (db: Database): LockedJob => ({
  name: 'invariant-check',
  command: 'invariants',
  schedule: { kind: 'daily', at: '03:00' },
  async run({ log }) {
    const violations = await readSnapshot(db, findInvariantViolations);
    for (const { invariant, description, ids } of violations) {
      // Ids of rows only; there is nothing personal in them.
      log.error(
        { invariant, violations: ids.length, ids: ids.slice(0, LOGGED_IDS) },
        `invariant broken: ${description}`,
      );
    }
    return {
      details: Object.fromEntries([
        ['violations', violations.reduce((sum, { ids }) => sum + ids.length, 0)],
        ...violations.map(({ invariant, ids }) => [invariant, ids.length] as const),
      ]),
      foundProblems: violations.length > 0,
    };
  },
});
