import type { ProfileUpdate, UserRole } from '@tew-resident/shared/schemas/auth';
import { eq, sql } from 'drizzle-orm';

import type { Database, Queryable } from '../../db/client';
import { users } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import {
  createRateKeys,
  type RateKeys,
  type RateLimit,
  releaseRateEvents,
  takeRateLimits,
} from '../../security/rate-limit';
import { hashPassword, verifyPassword } from './password';
import {
  assertPasswordLength,
  consume,
  requestReset,
  revokePasswordTokens,
} from './password-tokens';
import {
  type Client,
  type NewSession,
  openSession,
  revokeUserSessions,
  type SessionUser,
} from './session';

/**
 * Wrong passwords, at login and when changing the password. Each limit refuses the right password
 * too until the window has passed, so guessing on tells nothing (R7). Somebody else can lock an
 * email this way; its owner stays signed in where they are, and gets back in at once with an
 * emailed link, which these limits do not touch.
 */
const failureLimits = (keys: RateKeys, email: string, ip: string): RateLimit[] => [
  { kind: 'LOGIN_FAIL', key: keys.email(email), max: 5, windowMinutes: 15 },
  { kind: 'LOGIN_FAIL', key: keys.ip(ip), max: 20, windowMinutes: 15 },
];

interface Account {
  id: string;
  role: UserRole;
  passwordHash: string | null;
}

export interface AuthService {
  /** `email` must be normalized. Throws UNAUTHENTICATED for every reason alike, or RATE_LIMITED. */
  login(input: { email: string; password: string }, client: Client): Promise<NewSession>;
  /** Keeps the session it is called with and ends the others, and every emailed link. */
  changePassword(
    user: SessionUser,
    input: { currentPassword: string; newPassword: string },
    client: Client,
  ): Promise<void>;
  updateProfile(userId: string, changes: ProfileUpdate): Promise<void>;
  requestReset(email: string, ip: string): Promise<void>;
  consumePasswordToken(token: string, password: string, client: Client): Promise<NewSession>;
}

export function createAuthService({
  db,
  hmacKey,
}: {
  db: Database;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
}): AuthService {
  const keys = createRateKeys(hmacKey);

  /**
   * The account whose password this is, or null. It counts as a failure before the check, which is
   * slow, so that guesses sent all at once are counted too; the caller releases `attempt` when the
   * login succeeds. An email without an account takes the same steps and the same time.
   */
  async function checkPassword(email: string, password: string, ip: string) {
    const attempt = await db.transaction((tx) =>
      takeRateLimits(tx, failureLimits(keys, email, ip)),
    );
    const [user] = await db
      .select({
        id: users.id,
        role: users.role,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email));
    const isRight = await verifyPassword(user?.isActive ? user.passwordHash : null, password);
    return { attempt, account: user && isRight ? user : null };
  }

  /**
   * Locks the account and checks that the password verified a moment ago is still its password: a
   * reset or a closed account in the meantime must not be undone by a slower request.
   */
  async function lockUnchanged(
    tx: Queryable,
    account: Account,
    strength: 'share' | 'update',
  ): Promise<boolean> {
    const [now] = await tx
      .select({ passwordHash: users.passwordHash, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, account.id))
      .for(strength);
    return now?.isActive === true && now.passwordHash === account.passwordHash;
  }

  return {
    async login({ email, password }, client) {
      const { attempt, account } = await checkPassword(email, password, client.ip);
      const session =
        account &&
        (await db.transaction(async (tx) => {
          if (!(await lockUnchanged(tx, account, 'share'))) return null;
          await releaseRateEvents(tx, attempt);
          return openSession(tx, account, client);
        }));
      if (!session) throw new DomainError('UNAUTHENTICATED', 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
      return session;
    },

    async changePassword(user, { currentPassword, newPassword }, client) {
      assertPasswordLength(user.role, newPassword, 'newPassword');
      const email = user.email.toLowerCase();
      const { attempt, account } = await checkPassword(email, currentPassword, client.ip);
      const passwordHash = account && (await hashPassword(newPassword));
      const changed =
        account?.id === user.id &&
        (await db.transaction(async (tx) => {
          if (!(await lockUnchanged(tx, account, 'update'))) return false;
          await tx
            .update(users)
            .set({ passwordHash, mustChangePassword: false })
            .where(eq(users.id, account.id));
          await revokeUserSessions(tx, account.id, { except: user.sessionId });
          await revokePasswordTokens(tx, account.id);
          await releaseRateEvents(tx, attempt);
          return true;
        }));
      if (!changed) {
        throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
          fields: { currentPassword: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' },
        });
      }
    },

    async updateProfile(userId, { fullName, phone }) {
      // Drizzle leaves out what is undefined.
      await db.update(users).set({ fullName, phone }).where(eq(users.id, userId));
    },

    requestReset: (email, ip) => requestReset({ db, keys }, email, ip),
    consumePasswordToken: (token, password, client) =>
      consume({ db, keys }, token, password, client),
  };
}

export interface NewAdmin {
  /** Normalized (shared/email.ts). */
  email: string;
  fullName: string;
  /** At least MIN_ADMIN_PASSWORD_LENGTH characters; throws VALIDATION for `password` otherwise. */
  password: string;
}

/** Creates an ADMIN account and returns its id, or null when an account has this email already. */
export async function createAdminAccount(
  db: Queryable,
  { email, fullName, password }: NewAdmin,
): Promise<string | null> {
  assertPasswordLength('ADMIN', password, 'password');
  const [created] = await db
    .insert(users)
    .values({ email, fullName, role: 'ADMIN', passwordHash: await hashPassword(password) })
    // The only unique value is the email (users_email_uq, any letter case).
    .onConflictDoNothing()
    .returning({ id: users.id });
  return created?.id ?? null;
}
