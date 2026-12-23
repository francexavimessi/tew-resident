import type { Transaction } from '../../db/client';
import { auditLogs } from '../../db/schema';

/** Who did it. A booker has no account, so only the kind is kept. */
export type AuditActor =
  { kind: 'ADMIN'; userId: string } | { kind: 'BOOKER' } | { kind: 'SYSTEM' };

export interface AuditEntry {
  /** What happened, such as `SETTINGS_UPDATED`. */
  action: string;
  /** The kind of row, such as `room_type`. */
  entity: string;
  /** Null for something without an id, such as the settings. */
  entityId?: string | null;
  /**
   * Ids, statuses and names of changed fields. Never what was typed: no names, contact details,
   * account numbers or passwords.
   */
  data?: Record<string, string | number | boolean | null | readonly string[]>;
}

/** Records an action. It takes the transaction of the action, so neither is saved alone. */
export async function recordAudit(
  tx: Transaction,
  actor: AuditActor,
  { action, entity, entityId = null, data }: AuditEntry,
): Promise<void> {
  await tx.insert(auditLogs).values({
    actorKind: actor.kind,
    actorUserId: actor.kind === 'ADMIN' ? actor.userId : null,
    action,
    entity,
    entityId,
    data: data ?? null,
  });
}

/** The names of the fields a request changes, for `data`. */
export const fieldsOf = (changes: object): string[] =>
  Object.entries(changes)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name)
    .sort();
