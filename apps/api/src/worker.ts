import path from 'node:path';

import { EnvError, loadEnv, type Env } from './config/env';
import { createDb } from './db/client';
import { createJobs } from './jobs/registry';
import { createScheduler } from './jobs/scheduler';
import { createLogger } from './log';
import { createNotificationDispatcher } from './modules/notifications/runtime';
import { createLocalStorageDriver } from './storage/local-driver';

/**
 * The worker: `node dist/worker.js` with the environment of the API, which does none of this
 * itself. It runs the background jobs (jobs/registry.ts) and sends all notifications and emails.
 * Several may run at once. It has no port: /api/health shows whether it works.
 */

/**
 * What is running at SIGTERM gets this long. The longest step is one round of emails
 * (SEND_TIMEOUT_MS, 30 s) with its bookkeeping. Whoever stops the worker must wait longer than this
 * before SIGKILL; if it is killed, transactions are rolled back and emails are sent again.
 */
const STOP_TIMEOUT_MS = 40_000;

function loadEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    if (error instanceof EnvError) {
      // Names and reasons only; EnvError never carries values.
      createLogger({ level: 'info' }).fatal({ variables: error.variables }, error.message);
      process.exit(1);
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const env = loadEnvOrExit();
  const log = createLogger({ level: env.LOG_LEVEL }).child({ process: 'worker' });
  const connection = createDb(env.DATABASE_URL, {
    // All jobs at once: two connections for each of the three long ones (its lock and its work), one
    // for the hold sweep, and the emails that are sent at the same time.
    max: 15,
    applicationName: 'tew-resident-worker',
    onIdleError: (error) => log.warn({ err: error }, 'idle database connection failed'),
  });
  const { db } = connection;
  const storage = createLocalStorageDriver(path.resolve(env.UPLOADS_DIR));
  const dispatcher = createNotificationDispatcher(env, { db, log });
  const scheduler = createScheduler({
    db,
    jobs: createJobs({ db, storage, dispatcher, log }),
    databaseUrl: env.DATABASE_URL,
    log,
  });

  const shutdown = async (signal: NodeJS.Signals) => {
    log.info({ signal }, 'worker stopping');
    if (!(await scheduler.stop(STOP_TIMEOUT_MS))) {
      log.error('worker stopped before its jobs were finished');
      process.exit(1);
    }
    await connection.close();
    log.info('worker stopped');
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      shutdown(signal).catch((error: unknown) => {
        log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      });
    });
  }

  await scheduler.start();
  log.info('worker started');
}

main().catch((error: unknown) => {
  createLogger({ level: 'info' }).fatal({ err: error }, 'worker failed to start');
  process.exit(1);
});
