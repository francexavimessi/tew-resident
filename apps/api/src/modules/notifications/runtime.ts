import type { Logger } from 'pino';

import type { Env } from '../../config/env';
import type { Database } from '../../db/client';
import { createMailer } from '../../mail/mailer';
import { createChannels } from '../../notifications/channels/registry';
import { createDispatcher, type Dispatcher } from './dispatcher';

/** The dispatcher with every channel that the environment sets up. */
export function createNotificationDispatcher(
  env: Env,
  { db, log }: { db: Database; log: Logger },
): Dispatcher {
  const mailer = createMailer(env);
  if (!mailer) {
    log.warn('SMTP_URL is not set: no email is sent and email deliveries are recorded as SKIPPED');
  }
  const channels = createChannels({
    db,
    mailer,
    siteUrl: env.PUBLIC_SITE_URL,
    hmacKey: env.AUTH_HMAC_KEY,
    disabled: env.DISABLED_CHANNELS,
  });
  return createDispatcher({ db, channels, log });
}
