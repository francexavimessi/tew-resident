import { eq, sql } from 'drizzle-orm';

import type { Transaction } from '../../db/client';
import { lockActingAdmin } from '../../db/lock-order';
import { users } from '../../db/schema';
import { DomainError } from '../../http/errors';
import { fieldsOf, recordAudit } from '../audit/log';
import { revokePasswordTokens } from '../auth/password-tokens';
import { revokeUserSessions } from '../auth/session';

/**
 * CREATED   a new account without a password
 * EXISTING  the account this email had: a former resident
 * REOPENED  the same, but it was closed
 */
export type AccountResult = 'CREATED' | 'EXISTING' | 'REOPENED';

export interface Resident {
  /** Of the booking, normalized. */
  email: string;
  fullName: string;
  phone: string;
}

const accountOf = (tx: Transaction, email: string) =>
  tx
    .select({
      id: users.id,
      role: users.role,
      isActive: users.isActive,
      fullName: users.fullName,
      phone: users.phone,
    })
    .from(users)
    .where(eq(sql`lower(${users.email})`, email));

/**
 * The account of a new resident, found by the email of the booking and locked until `tx` ends, so
 * it cannot be closed before the tenancy is there (AC-15).
 *
 * An account belongs to whoever reads its email: that is where every link to set a password goes,
 * and check-in sends one there. So the account that has the email is used, with the name and phone
 * of the booking; the email itself never changes here.
 *  - An open account keeps its password and sessions. It is the same person who comes back.
 *  - A closed account opens again without a password, sessions or links. It may have been closed
 *    because someone else got in, so only the emailed link leads back in.
 *  - The account of an ADMIN is refused, open or closed (G25), and not even locked.
 */
export async function openResidentAccount(
  tx: Transaction,
  { email, fullName, phone }: Resident,
  adminId: string,
): Promise<{ userId: string; account: AccountResult }> {
  const audit = (
    entityId: string,
    action: string,
    data: Parameters<typeof recordAudit>[2]['data'],
  ) =>
    recordAudit(tx, { kind: 'ADMIN', userId: adminId }, { action, entity: 'user', entityId, data });
  await lockActingAdmin(tx, adminId);

  // Waits for another check-in of the same new email, then finds the account that one made.
  const [created] = await tx
    .insert(users)
    .values({ email, fullName, phone, role: 'RESIDENT' })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (created) {
    await audit(created.id, 'USER_CREATED', { role: 'RESIDENT' });
    return { userId: created.id, account: 'CREATED' };
  }

  const [found] = await accountOf(tx, email);
  if (found?.role === 'ADMIN') {
    throw new DomainError('EMAIL_IS_ADMIN', 'อีเมลนี้เป็นบัญชีผู้ดูแล จึงเช็กอินเป็นผู้อาศัยไม่ได้ กรุณาใช้อีเมลอื่น');
  }
  const [user] = await accountOf(tx, email).for('update');
  // Its email was changed a moment ago. Rare enough to let the admin press the button again.
  if (!user) throw new DomainError('INVALID_TRANSITION', 'บัญชีนี้เพิ่งถูกแก้ไข กรุณาลองใหม่');

  const changed = {
    fullName: fullName === user.fullName ? undefined : fullName,
    phone: phone === user.phone ? undefined : phone,
  };
  const fields = fieldsOf(changed);
  if (!user.isActive) {
    await tx
      .update(users)
      .set({ ...changed, isActive: true, passwordHash: null, mustChangePassword: false })
      .where(eq(users.id, user.id));
    await revokePasswordTokens(tx, user.id);
    await revokeUserSessions(tx, user.id);
    await audit(user.id, 'USER_UPDATED', {
      fields: [...fields, 'isActive'].sort(),
      isActive: true,
    });
    return { userId: user.id, account: 'REOPENED' };
  }
  if (fields.length > 0) {
    await tx.update(users).set(changed).where(eq(users.id, user.id));
    await audit(user.id, 'USER_UPDATED', { fields });
  }
  return { userId: user.id, account: 'EXISTING' };
}
