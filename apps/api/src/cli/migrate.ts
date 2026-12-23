/**
 * `pnpm db:migrate`: applies pending migrations from apps/api/drizzle to DATABASE_URL.
 * Needs only DATABASE_URL (and optionally LOG_LEVEL). Exits 1 on failure,
 * or 75 when it gave up waiting for a lock: it is safe to run again.
 */
import { EnvError, envSchema, parseEnv } from '../config/env';
import { migrateDatabase, migrationExitCode, migrationFailureMessage } from '../db/migrate';
import { createLogger } from '../log';

const migrateEnvSchema = envSchema.pick({ DATABASE_URL: true, LOG_LEVEL: true });

async function main(): Promise<void> {
  let env;
  try {
    env = parseEnv(migrateEnvSchema);
  } catch (error) {
    if (error instanceof EnvError) {
      // Names and reasons only; EnvError never carries values.
      createLogger({ level: 'info' }).fatal({ variables: error.variables }, error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const logger = createLogger({ level: env.LOG_LEVEL });
  try {
    const { applied, total } = await migrateDatabase(env.DATABASE_URL);
    logger.info(
      { applied, total },
      applied > 0 ? 'migrations applied' : 'database already up to date',
    );
  } catch (error) {
    logger.fatal({ err: error }, migrationFailureMessage(error));
    process.exitCode = migrationExitCode(error);
  }
}

await main();
