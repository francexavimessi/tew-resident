import type { TestEmailResult } from '@tew-resident/shared/schemas/settings';
import { eq } from 'drizzle-orm';

import type { Database } from '../../db/client';
import { settings } from '../../db/schema';
import { DomainError, GENERIC_MESSAGES } from '../../http/errors';
import { loadDormIdentity } from '../../mail/dorm';
import { MailError, type Mailer } from '../../mail/mailer';
import { testMail } from '../../mail/templates/test-mail';
import { releaseRateEvents, takeRateLimits } from '../../security/rate-limit';
import { hmacHex } from '../../security/tokens';

/** The admin is waiting for the answer. */
const TIMEOUT_MS = 10_000;

/** For the whole dorm, not per address: the address is a setting that an admin can change. */
const MAX_PER_HOUR = 5;

const NO_SMTP = 'ระบบยังไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล (SMTP_URL) จึงยังไม่มีอีเมลใดถูกส่ง';

/** What an admin can do about it, from the fixed names of MailError. */
function explain({ message, maybeSent }: MailError): string {
  if (/ (EAUTH|ENOAUTH)\b/.test(message)) return 'เซิร์ฟเวอร์อีเมลไม่ยอมรับชื่อผู้ใช้หรือรหัสผ่าน';
  if (/ EENVELOPE\b/.test(message)) return 'เซิร์ฟเวอร์อีเมลไม่ยอมรับที่อยู่ผู้ส่งหรือผู้รับ';
  if (/ ETLS\b/.test(message)) return 'เชื่อมต่อกับเซิร์ฟเวอร์อีเมลแบบเข้ารหัสไม่ได้';
  return maybeSent
    ? 'ส่งไม่สำเร็จหรือเซิร์ฟเวอร์อีเมลไม่ตอบภายใน 10 วินาที กรุณาตรวจกล่องจดหมายก่อนลองใหม่'
    : 'เชื่อมต่อกับเซิร์ฟเวอร์อีเมลไม่ได้ หรือเซิร์ฟเวอร์ไม่รับอีเมลนี้';
}

/**
 * Sends one email now, past the outbox, to the saved admin address and nowhere else (AC-32).
 * Attempts that certainly reached nobody do not count against the limit.
 */
export async function sendTestEmail({
  db,
  mailer,
  hmacKey,
}: {
  db: Database;
  mailer: Mailer | null;
  /** AUTH_HMAC_KEY */
  hmacKey: string;
}): Promise<TestEmailResult> {
  const [saved] = await db
    .select({ to: settings.adminNotifyEmail })
    .from(settings)
    .where(eq(settings.id, 1));
  const to = saved?.to ?? null;
  if (to === null) {
    throw new DomainError('VALIDATION', GENERIC_MESSAGES.VALIDATION, {
      fields: { adminNotifyEmail: 'กรุณาบันทึกอีเมลผู้ดูแลก่อนทดสอบส่ง' },
    });
  }
  if (!mailer) return { sent: false, to, message: NO_SMTP, detail: null };

  const attempt = await db.transaction((tx) =>
    takeRateLimits(tx, [
      {
        // The kind is shared with other emails; the key makes the count its own.
        kind: 'CODE_SENT',
        key: hmacHex(hmacKey, 'rate:test-email', 'dorm'),
        max: MAX_PER_HOUR,
        windowMinutes: 60,
      },
    ]),
  );
  try {
    await mailer.send({ to, ...testMail(await loadDormIdentity(db)) }, { timeoutMs: TIMEOUT_MS });
    return { sent: true, to, message: null, detail: null };
  } catch (error) {
    if (!(error instanceof MailError)) throw error;
    if (!error.maybeSent) await releaseRateEvents(db, attempt);
    return { sent: false, to, message: explain(error), detail: error.message };
  }
}
