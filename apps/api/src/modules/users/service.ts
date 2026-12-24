import type {
  NewAdminRequest,
  User,
  UserChanges,
  UsersPage,
  UsersQuery,
} from '@tew-resident/shared/schemas/users';
import { and, asc, eq, ilike, inArray, isNotNull, or, type SQL, sql } from 'drizzle-orm';

import type { Database, Queryable, Transaction } from '../../db/client';
import { isPgError, PG_ERROR } from '../../db/errors';
import { lockActorAndAccount } from '../../db/lock-order';
import { rooms, tenancies, users } from '../../db/schema';
import { DomainError, orNotFound } from '../../http/errors';
import { createRateKeys } from '../../security/rate-limit';
import { recordAudit, fieldsOf } from '../audit/log';
import { createTemporaryPassword, hashPassword } from '../auth/password';
import { forgetFailedLogins, revokePasswordTokens } from '../auth/password-tokens';
import { createAdminAccount } from '../auth/service';
import { revokeUserSessions, type SessionUser } from '../auth/session';

/**
 * Accounts, as an admin manages them (AC-33). Residents get theirs at check-in (T21).
 *
 *  - A new email, a closed account and a reset password end the person's sessions and emailed links
 *    in the same transaction, which locks the account first, as every login does (with it only
 *    admins, see db/lock-order.ts).
 *  - Admins cannot close or reset their own account. With a new email for themselves they stay
 *    signed in here and are signed out elsewhere.
 *  - At least one admin stays active, also when two admins close each other at the same time.
 *  - An account with an ACTIVE tenancy cannot be closed.
 */
export interface UsersService {
  list(query: UsersQuery): Promise<UsersPage>;
  createAdmin(admin: SessionUser, input: NewAdminRequest): Promise<User>;
  update(admin: SessionUser, userId: string, changes: UserChanges): Promise<User>;
  /** Returns the temporary password. It is kept nowhere else: only its hash is stored. */
  resetPassword(admin: SessionUser, userId: string): Promise<string>;
}

const emailTaken = () => {
  const message = 'อีเมลนี้มีบัญชีอยู่แล้ว';
  return new DomainError('EMAIL_ALREADY_EXISTS', message, { fields: { email: message } });
};

/** `%`, `_` and `\` in what was typed mean themselves. */
const contains = (typed: string) => `%${typed.replace(/[\\%_]/g, '\\$&')}%`;

function matches(typed: string): SQL | undefined {
  const digits = typed.replace(/[\s-]/g, '');
  return or(
    ilike(users.fullName, contains(typed)),
    ilike(users.email, contains(typed)),
    /^[0-9]+$/.test(digits) ? ilike(users.phone, contains(digits)) : undefined,
  );
}

const readUsers = (db: Queryable, where: SQL | undefined) =>
  db
    .select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      role: users.role,
      isActive: users.isActive,
      hasPassword: sql<boolean>`${isNotNull(users.passwordHash)}`,
      mustChangePassword: users.mustChangePassword,
      roomNumber: rooms.number,
    })
    .from(users)
    // At most one ACTIVE tenancy per person, so no user appears twice.
    .leftJoin(tenancies, and(eq(tenancies.userId, users.id), eq(tenancies.status, 'ACTIVE')))
    .leftJoin(rooms, eq(rooms.id, tenancies.roomId))
    .where(where)
    .orderBy(asc(users.fullName), asc(users.id));

const readUser = async (db: Queryable, id: string): Promise<User> =>
  orNotFound((await readUsers(db, eq(users.id, id)))[0]);

async function lockUser(tx: Transaction, id: string) {
  const [user] = await tx
    .select({
      email: users.email,
      fullName: users.fullName,
      phone: users.phone,
      role: users.role,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, id))
    .for('update');
  return orNotFound(user);
}

/**
 * Every active admin, always in the same order, so two admins closing each other take turns. Those
 * of `ids` who are admins are locked with them even if they are closed, or they would come too late.
 */
async function lockActiveAdmins(tx: Transaction, ids: string[]): Promise<string[]> {
  const admins = await tx
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.role, 'ADMIN'), or(eq(users.isActive, true), inArray(users.id, ids))))
    .orderBy(asc(users.id))
    .for('update');
  return admins.filter(({ isActive }) => isActive).map(({ id }) => id);
}

function assertNotOwn(admin: SessionUser, userId: string, message: string): void {
  if (admin.id === userId) throw new DomainError('OWN_ACCOUNT', message);
}

async function hasActiveTenancy(tx: Transaction, userId: string): Promise<boolean> {
  const [tenancy] = await tx
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.userId, userId), eq(tenancies.status, 'ACTIVE')))
    .limit(1);
  return tenancy !== undefined;
}

export function createUsersService({
  db,
  hmacKey,
}: {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
}): UsersService {
  const keys = createRateKeys(hmacKey);

  return {
    async list({ page, pageSize, q, role }) {
      const where = and(
        role === undefined ? undefined : eq(users.role, role),
        q == null ? undefined : matches(q),
      );
      const [items, total] = await Promise.all([
        readUsers(db, where)
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.$count(users, where),
      ]);
      return { items, page, pageSize, total };
    },

    createAdmin: (admin, input) =>
      db.transaction(async (tx) => {
        const id = await createAdminAccount(tx, input);
        if (id === null) throw emailTaken();
        await recordAudit(
          tx,
          { kind: 'ADMIN', userId: admin.id },
          { action: 'USER_CREATED', entity: 'user', entityId: id, data: { role: 'ADMIN' } },
        );
        return readUser(tx, id);
      }),

    async update(admin, userId, changes) {
      const isClosing = changes.isActive === false;
      if (isClosing) assertNotOwn(admin, userId, 'ปิดบัญชีของตัวเองไม่ได้ กรุณาให้ผู้ดูแลคนอื่นปิดให้');
      try {
        return await db.transaction(async (tx) => {
          const activeAdmins = isClosing ? await lockActiveAdmins(tx, [admin.id, userId]) : [];
          if (!isClosing) await lockActorAndAccount(tx, admin.id, userId);
          const user = await lockUser(tx, userId);
          const { email, fullName, phone, isActive } = changes;
          const changed = {
            email: email === user.email.toLowerCase() ? undefined : email,
            fullName: fullName === user.fullName ? undefined : fullName,
            phone: phone === user.phone ? undefined : phone,
            isActive: isActive === user.isActive ? undefined : isActive,
          };
          const fields = fieldsOf(changed);
          if (fields.length === 0) return readUser(tx, userId);

          if (changed.isActive === false) {
            if (await hasActiveTenancy(tx, userId)) {
              throw new DomainError(
                'ACTIVE_TENANCY_EXISTS',
                'ผู้อาศัยคนนี้ยังมีสัญญาเช่าอยู่ กรุณาเช็กเอาต์ก่อนปิดบัญชี',
              );
            }
            if (user.role === 'ADMIN' && activeAdmins.every((id) => id === userId)) {
              throw new DomainError('LAST_ADMIN', 'ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 บัญชี');
            }
          }
          await tx.update(users).set(changed).where(eq(users.id, userId));
          if (changed.email !== undefined || changed.isActive === false) {
            await revokePasswordTokens(tx, userId);
            await revokeUserSessions(
              tx,
              userId,
              admin.id === userId ? { except: admin.sessionId } : {},
            );
          }
          await recordAudit(
            tx,
            { kind: 'ADMIN', userId: admin.id },
            {
              action: 'USER_UPDATED',
              entity: 'user',
              entityId: userId,
              data: {
                fields,
                ...(changed.isActive === undefined ? {} : { isActive: changed.isActive }),
              },
            },
          );
          return readUser(tx, userId);
        });
      } catch (error) {
        if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, 'users_email_uq')) throw emailTaken();
        throw error;
      }
    },

    async resetPassword(admin, userId) {
      assertNotOwn(admin, userId, 'รีเซ็ตรหัสผ่านของตัวเองไม่ได้ กรุณาใช้เมนูเปลี่ยนรหัสผ่าน');
      const temporaryPassword = createTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword); // slow, so not inside the transaction
      await db.transaction(async (tx) => {
        await lockActorAndAccount(tx, admin.id, userId);
        const user = await lockUser(tx, userId);
        if (!user.isActive) {
          throw new DomainError('INVALID_TRANSITION', 'บัญชีนี้ปิดอยู่ กรุณาเปิดบัญชีก่อนรีเซ็ตรหัสผ่าน');
        }
        await tx
          .update(users)
          .set({ passwordHash, mustChangePassword: true })
          .where(eq(users.id, userId));
        await revokePasswordTokens(tx, userId);
        await revokeUserSessions(tx, userId);
        await forgetFailedLogins(tx, keys, user.email);
        await recordAudit(
          tx,
          { kind: 'ADMIN', userId: admin.id },
          { action: 'USER_PASSWORD_RESET', entity: 'user', entityId: userId },
        );
      });
      return temporaryPassword;
    },
  };
}
