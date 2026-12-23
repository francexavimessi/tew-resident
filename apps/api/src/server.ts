import { buildApp } from './app';
import { isTestSecret } from './captcha/turnstile';
import { EnvError, loadEnv, type Env } from './config/env';
import { createDb } from './db/client';
import { createLogger } from './log';
import { createMailer } from './mail/mailer';
import { createNotificationRuntime, runsOutboxInApi } from './modules/notifications/runtime';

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
  const connection = createDb(env.DATABASE_URL, {
    // Called only after the app exists: the pool connects on the first query.
    onIdleError: (error) => app.log.warn({ err: error }, 'idle database connection failed'),
  });
  const mailer = createMailer(env);
  const app = buildApp(env, { db: connection.db, mailer });
  if (isTestSecret(env.TURNSTILE_SECRET_KEY)) {
    app.log.warn('Turnstile runs with a test key: the forms are not protected against bots');
  }
  // T24: the worker takes this over; until then only `pnpm dev` sends notifications.
  const outbox = runsOutboxInApi(env.NODE_ENV)
    ? createNotificationRuntime(env, { db: connection.db, mailer, log: app.log }).loop
    : undefined;
  // Runs after the server stops taking requests and in-flight ones finish.
  app.addHook('onClose', async () => {
    await outbox?.stop();
    await connection.close();
  });

  const shutdown = (signal: NodeJS.Signals) => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  await app.listen({ host: env.HOST, port: env.PORT });
  outbox?.start();
}

main().catch((error: unknown) => {
  createLogger({ level: 'info' }).fatal({ err: error }, 'api failed to start');
  process.exit(1);
});
