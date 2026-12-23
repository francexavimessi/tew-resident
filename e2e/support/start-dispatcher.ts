/**
 * webServer command (playwright.config.ts): sends the emails and notifications of the e2e database,
 * in a process of its own next to the production build of the API. It runs the API's own runtime
 * with the API's own environment and changes nothing about either.
 *
 * T24 replaces this file with the worker: `node dist/worker.js` with the same environment.
 *
 * Run with tsx, because it imports the source of apps/api:
 * `apps/api/node_modules/.bin/tsx e2e/support/start-dispatcher.ts`.
 */
import { loadEnv } from '../../apps/api/src/config/env';
import { createDb } from '../../apps/api/src/db/client';
import { createLogger } from '../../apps/api/src/log';
import { createMailer } from '../../apps/api/src/mail/mailer';
import { createNotificationRuntime } from '../../apps/api/src/modules/notifications/runtime';
import { apiEnvironment } from './api-env.ts';

const env = loadEnv(apiEnvironment({ siteIndexable: false }));
const log = createLogger({ level: env.LOG_LEVEL });
const connection = createDb(env.DATABASE_URL, {
  applicationName: 'tew-resident-e2e-dispatcher',
  onIdleError: (error) => log.warn({ err: error }, 'idle database connection failed'),
});
const { loop } = createNotificationRuntime(env, {
  db: connection.db,
  mailer: createMailer(env),
  log,
});
loop.start();
console.log('e2e dispatcher is running');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void loop
      .stop()
      .then(() => connection.close())
      .finally(() => process.exit(0));
  });
}
