import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Database, Transaction } from '../../db/client';
import { bookings, manageTokens, visits } from '../../db/schema';
import { DomainError } from '../../http/errors';
import { hashToken, isToken } from '../../security/tokens';
import { type BookerItem, type NewBookerSession, openBookerSession } from './session';

/** The "manage" links in emails to bookers (AC-47). channels/email-booker.ts creates them. */

const linkUnknown = () => new DomainError('NOT_FOUND', 'ลิงก์ไม่ถูกต้อง');

/**
 * Opens an ITEM session for the booking or visit of a link. It works any number of times until the
 * item is finished; then it is LINK_EXPIRED (G24), also when nobody revoked it.
 */
export async function exchangeManageLink(
  db: Database,
  token: string,
): Promise<{ email: string; session: NewBookerSession }> {
  if (!isToken(token)) throw linkUnknown();
  return db.transaction(async (tx) => {
    const [link] = await tx
      .select({
        bookingId: manageTokens.bookingId,
        visitId: manageTokens.visitId,
        email: sql<string>`coalesce(${bookings.contactEmail}, ${visits.contactEmail})`,
        isOpen: sql<boolean>`${manageTokens.revokedAt} IS NULL AND coalesce(
          ${bookings.status} IN ('PENDING', 'APPROVED'),
          ${visits.status} IN ('REQUESTED', 'CONFIRMED'))`,
      })
      .from(manageTokens)
      .leftJoin(bookings, eq(bookings.id, manageTokens.bookingId))
      .leftJoin(visits, eq(visits.id, manageTokens.visitId))
      .where(eq(manageTokens.tokenHash, hashToken(token)));
    if (!link) throw linkUnknown();
    const { bookingId, visitId, email, isOpen } = link;
    const item = bookingId !== null ? { bookingId } : visitId !== null ? { visitId } : null;
    if (!isOpen || !item) {
      throw new DomainError('LINK_EXPIRED', 'รายการนี้สิ้นสุดแล้ว ลิงก์จึงใช้ไม่ได้อีก');
    }
    return { email, session: await openBookerSession(tx, { scope: 'ITEM', email, ...item }) };
  });
}

/**
 * Ends the links of a booking or visit. Call it in the transaction that finishes the item (T21,
 * T23). Sessions already open go on until they expire, so the booker still sees the result.
 */
export async function revokeForItem(tx: Transaction, item: BookerItem): Promise<void> {
  const ofItem =
    'bookingId' in item
      ? eq(manageTokens.bookingId, item.bookingId)
      : eq(manageTokens.visitId, item.visitId);
  await tx
    .update(manageTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(ofItem, isNull(manageTokens.revokedAt)));
}
