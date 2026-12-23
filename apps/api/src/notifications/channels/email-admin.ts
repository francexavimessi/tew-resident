import type { Database } from '../../db/client';
import { settings } from '../../db/schema';
import { loadDormIdentity } from '../../mail/dorm';
import type { Mailer } from '../../mail/mailer';
import { adminNotificationMail } from '../../mail/templates/admin-notification';
import { describeForAdmin } from '../admin-message';
import { type Channel, NO_SMTP, NOT_FOUND, SENT, skipped } from './types';

/** One email per event to `settings.admin_notify_email`. */
export function createEmailAdminChannel({
  db,
  mailer,
  siteUrl,
}: {
  db: Database;
  mailer: Mailer | null;
  siteUrl: string;
}): Channel {
  return {
    name: 'email-admin',
    audience: 'ADMIN',
    async deliver(event) {
      if (!mailer) return NO_SMTP;
      const [row] = await db.select({ to: settings.adminNotifyEmail }).from(settings);
      if (!row?.to) return skipped('no admin email is set');
      const message = await describeForAdmin(db, event);
      if (!message) return NOT_FOUND;
      const { title, facts, linkPath } = message;
      const dorm = await loadDormIdentity(db);
      await mailer.send({
        to: row.to,
        ...adminNotificationMail(dorm, { title, facts, url: `${siteUrl}${linkPath}` }),
      });
      return SENT;
    },
  };
}
