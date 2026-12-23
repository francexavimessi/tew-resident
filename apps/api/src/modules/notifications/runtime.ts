import type { Logger } from 'pino';

import type { Env } from '../../config/env';
import type { Database } from '../../db/client';
import type { Mailer } from '../../mail/mailer';
import { createChannels } from '../../notifications/channels/registry';
import { createDispatcher, type Dispatcher } from './dispatcher';
import { createOutboxLoop, type OutboxLoop, type OutboxLoopOptions } from './loop';

export interface NotificationRuntime {
  /** For one run on demand (`jobs run dispatch`, T24). */
  dispatcher: Dispatcher;
  /** Not started yet. */
  loop: OutboxLoop;
}

/** Builds everything that sends notifications from the environment. */
export function createNotificationRuntime(
  env: Env,
  {
    db,
    mailer,
    log,
    onCycle,
  }: {
    db: Database;
    /** From createMailer; null without SMTP_URL. */
    mailer: Mailer | null;
    log: Logger;
  } & Pick<OutboxLoopOptions, 'onCycle'>,
): NotificationRuntime {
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
  const dispatcher = createDispatcher({ db, channels, log });
  const loop = createOutboxLoop({ databaseUrl: env.DATABASE_URL, dispatcher, log, onCycle });
  return { dispatcher, loop };
}

/**
 * Whether the API process sends notifications itself. Only `pnpm dev`, until T24 adds the worker,
 * which then runs the loop everywhere; remove this and its use in server.ts at that point.
 */
export function runsOutboxInApi(nodeEnv: Env['NODE_ENV']): boolean {
  return nodeEnv === 'development';
}
