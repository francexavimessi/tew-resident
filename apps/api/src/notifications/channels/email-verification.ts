import {
  VERIFICATION_CODE_MINUTES,
  VERIFICATION_LINK_HOURS,
} from '@tew-resident/shared/booking-rules';
import { and, eq, gt, sql } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { emailVerifications, outboxEvents } from '../../db/schema';
import { loadDormIdentity } from '../../mail/dorm';
import { MailError, type Mailer } from '../../mail/mailer';
import { verificationMail } from '../../mail/templates/verification';
import { createToken, createVerificationCode, hashVerificationCode } from '../../security/tokens';
import { type Channel, NO_SMTP, NOT_FOUND, SENT, skipped } from './types';

/**
 * The code and link that confirm an email address (AC-46). Both are created here for every email
 * and replace the previous ones, so exactly the last email works.
 *
 * They are saved before the email is sent: whoever reads the email at once can already use it. If
 * the server then clearly refuses the email, the previous code comes back, because the previous
 * email is still the last one. If it is unclear whether the email arrived, the new code stays, and
 * the retry sends a newer one.
 */
export function createEmailVerificationChannel({
  db,
  mailer,
  siteUrl,
  hmacKey,
}: {
  db: Database;
  mailer: Mailer | null;
  siteUrl: string;
  hmacKey: string;
}): Channel {
  /** Saves a new code and link; returns them with what they replaced. */
  function replaceCode(id: string, eventId: number) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(emailVerifications)
        .where(eq(emailVerifications.id, id))
        .for('update');
      if (!row) return NOT_FOUND;
      if (row.verifiedAt || row.consumedAt) return skipped('the email is already confirmed');

      // A retry must not replace the code of an email that was requested later.
      const [later] = await tx
        .select({ id: outboxEvents.id })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.entity, 'email_verification'),
            eq(outboxEvents.entityId, id),
            gt(outboxEvents.id, eventId),
          ),
        )
        .limit(1);
      if (later) return skipped('a newer code was requested');

      const code = createVerificationCode();
      const link = createToken();
      const codeHmac = hashVerificationCode(
        hmacKey,
        id,
        // No code matches a decoy, but its row looks and expires like any other (R16).
        row.isDecoy ? createToken().token : code,
      );
      await tx
        .update(emailVerifications)
        .set({
          codeHmac,
          codeExpiresAt: sql`now() + make_interval(mins => ${VERIFICATION_CODE_MINUTES})`,
          linkTokenHash: link.hash,
          linkExpiresAt: sql`now() + make_interval(hours => ${VERIFICATION_LINK_HOURS})`,
          failedAttempts: 0,
          sendsCount: row.sendsCount + 1,
          lastSentAt: sql`now()`,
        })
        .where(eq(emailVerifications.id, id));
      return { code, token: link.token, codeHmac, previous: row };
    });
  }

  async function restoreCode(
    previous: typeof emailVerifications.$inferSelect,
    replacedBy: string,
  ): Promise<void> {
    const { codeHmac, codeExpiresAt, linkTokenHash, linkExpiresAt, sendsCount, lastSentAt } =
      previous;
    await db
      .update(emailVerifications)
      .set({
        codeHmac,
        codeExpiresAt,
        linkTokenHash,
        linkExpiresAt,
        sendsCount,
        lastSentAt,
        // Guesses made in the meantime count too.
        failedAttempts: sql`least(5, ${emailVerifications.failedAttempts} + ${previous.failedAttempts})`,
      })
      .where(
        and(eq(emailVerifications.id, previous.id), eq(emailVerifications.codeHmac, replacedBy)),
      );
  }

  return {
    name: 'email-verification',
    audience: 'VERIFICATION',
    async deliver({ id: eventId, entityId }) {
      if (!mailer) return NO_SMTP;
      if (!entityId) return NOT_FOUND;
      const dorm = await loadDormIdentity(db);
      const replaced = await replaceCode(entityId, eventId);
      if ('status' in replaced) return replaced;
      const { code, token, codeHmac, previous } = replaced;
      if (previous.isDecoy) return skipped('decoy');

      try {
        await mailer.send({
          to: previous.email,
          ...verificationMail(dorm, {
            code,
            purpose: previous.purpose,
            verifyUrl: `${siteUrl}/verify#token=${token}`,
          }),
        });
      } catch (error) {
        if (error instanceof MailError && !error.maybeSent) await restoreCode(previous, codeHmac);
        throw error;
      }
      return SENT;
    },
  };
}
