import { EnvError, envSchema, parseEnv } from '../config/env';
import { migrateDatabase, migrationExitCode, migrationFailureMessage } from '../db/migrate';
import { createLogger } from '../log';

const migrateEnvSchema = envSchema.pick({ DATABASE_URL: true, LOG_LEVEL: true });

/**
 * `migrate` (`pnpm db:migrate`): applies pending migrations from apps/api/drizzle to DATABASE_URL.
 * Needs only DATABASE_URL (and optionally LOG_LEVEL). Exits 1 on failure,
 * or 75 when it gave up waiting for a lock: it is safe to run again.
 */
export async function migrate(): Promise<number> {
  let env;
  try {
    env = parseEnv(migrateEnvSchema);
  } catch (error) {
    if (error instanceof EnvError) {
      // Names and reasons only; EnvError never carries values.
      createLogger({ level: 'info' }).fatal({ variables: error.variables }, error.message);
      return 1;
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
    return 0;
  } catch (error) {
    logger.fatal({ err: error }, migrationFailureMessage(error));
    return migrationExitCode(error);
  }
}
