import { normalizeEmail } from '@tew-resident/shared/email';
import { normalizePhone } from '@tew-resident/shared/phone';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { blocklistEntries } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES, orNotFound } from '../../http/errors';
import { recordAudit } from '../audit/log';

/**
 * Blocking and unblocking contacts (AC-53), for the admin routes (routes.ts). Entries are never
 * deleted: unblocking closes one, and blocking again opens another. The audit rows name neither
 * the contact nor the reason.
 */
export type BlocklistEntry = typeof blocklistEntries.$inferSelect;

export interface NewBlock {
  kind: BlocklistEntry['kind'];
  /** As typed; stored normalized, which is what the policy compares. */
  value: string;
  reason: string;
}

async function activeEntry(tx: Transaction, kind: NewBlock['kind'], value: string) {
  const [entry] = await tx
    .select()
    .from(blocklistEntries)
    .where(
      and(
        eq(blocklistEntries.kind, kind),
        eq(blocklistEntries.value, value),
        isNull(blocklistEntries.removedAt),
      ),
    );
  return entry;
}

/**
 * Blocks an email or phone number. When it is blocked already, that entry stays as it is and
 * `created` is false. Throws VALIDATION for `value`.
 */
export async function blockContact(
  db: Database,
  adminId: string,
  { kind, value: typed, reason }: NewBlock,
): Promise<{ entry: BlocklistEntry; created: boolean }> {
  const value = kind === 'EMAIL' ? normalizeEmail(typed) : normalizePhone(typed);
  if (value === null) {
    throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
      fields: { value: kind === 'EMAIL' ? 'อีเมลไม่ถูกต้อง' : 'เบอร์โทรไม่ถูกต้อง' },
    });
  }
  return db.transaction(async (tx) => {
    const [entry] = await tx
      .insert(blocklistEntries)
      .values({ kind, value, reason, createdBy: adminId })
      // blocklist_entries_active_uq is the only unique value. It waits for a block in progress.
      .onConflictDoNothing()
      .returning();
    if (!entry) {
      return { entry: orNotFound(await activeEntry(tx, kind, value)), created: false };
    }
    await recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      {
        action: 'CONTACT_BLOCKED',
        entity: 'blocklist_entry',
        entityId: entry.id,
        data: { kind },
      },
    );
    return { entry, created: true };
  });
}

/** Throws NOT_FOUND, or INVALID_TRANSITION when it was unblocked before. */
export async function unblockContact(
  db: Database,
  adminId: string,
  id: string,
  reason: string,
): Promise<BlocklistEntry> {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({ kind: blocklistEntries.kind, removedAt: blocklistEntries.removedAt })
      .from(blocklistEntries)
      .where(eq(blocklistEntries.id, id))
      .for('update');
    const { kind, removedAt } = orNotFound(before);
    if (removedAt) throw new DomainError('INVALID_TRANSITION', 'รายการนี้ถูกปลดบล็อกไปแล้ว');
    const [entry] = await tx
      .update(blocklistEntries)
      .set({ removedAt: sql`now()`, removedBy: adminId, removeReason: reason })
      .where(eq(blocklistEntries.id, id))
      .returning();
    await recordAudit(
      tx,
      { kind: 'ADMIN', userId: adminId },
      { action: 'CONTACT_UNBLOCKED', entity: 'blocklist_entry', entityId: id, data: { kind } },
    );
    return orNotFound(entry);
  });
}
