import { RESET_PASSWORD_MINUTES, SET_PASSWORD_HOURS } from '@tew-resident/shared/booking-rules';
import { eq, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { passwordTokens, users } from '../../db/schema';
import { loadDormIdentity } from '../../mail/dorm';
import type { Mailer } from '../../mail/mailer';
import { resetPasswordMail } from '../../mail/templates/reset-password';
import { setPasswordMail } from '../../mail/templates/set-password';
import { createToken } from '../../security/tokens';
import { type Channel, NO_SMTP, NOT_FOUND, SENT, skipped } from './types';

/** Links to set the first password or a new one. The token is created here, once per email. */
export function createEmailUserChannel({
  db,
  mailer,
  siteUrl,
}: {
  db: Database;
  mailer: Mailer | null;
  siteUrl: string;
}): Channel {
  return {
    name: 'email-user',
    audience: 'ACCOUNT',
    async deliver({ type, entityId }) {
      if (!mailer) return NO_SMTP;
      if (!entityId) return NOT_FOUND;
      const isReset = type === 'PASSWORD_RESET_REQUESTED';
      const { token, hash } = createToken();
      // Whoever changes the email or closes the account locks it first and ends its links. So the
      // link goes to the address the account has now, or is over before anybody reads it.
      const user = await db.transaction(async (tx) => {
        const [found] = await tx
          .select({ email: users.email, isActive: users.isActive })
          .from(users)
          .where(eq(users.id, entityId))
          .for('no key update');
        if (found?.isActive) {
          await tx.insert(passwordTokens).values({
            userId: entityId,
            purpose: isReset ? 'RESET' : 'SET',
            tokenHash: hash,
            expiresAt: isReset
              ? sql`now() + make_interval(mins => ${RESET_PASSWORD_MINUTES})`
              : sql`now() + make_interval(hours => ${SET_PASSWORD_HOURS})`,
          });
        }
        return found;
      });
      if (!user) return NOT_FOUND;
      if (!user.isActive) return skipped('the account is closed');

      const dorm = await loadDormIdentity(db);
      const content = isReset
        ? resetPasswordMail(dorm, { url: `${siteUrl}/reset-password#token=${token}` })
        : setPasswordMail(dorm, { url: `${siteUrl}/set-password#token=${token}` });
      await mailer.send({ to: user.email, ...content });
      return SENT;
    },
  };
}
