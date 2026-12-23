/**
 * `pnpm db:seed -- --config seed/dorm.example.json [--if-empty] [--demo-activity]`: loads a dorm
 * from a seed config into DATABASE_URL and its pictures into UPLOADS_DIR (see src/seed/load.ts).
 * An admin is created only when SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are both set, which
 * production refuses.
 * Exits 1 on failure. Logs counts only: never an email, a password or a config value.
 */
import path from 'node:path';

import { EnvError, loadStorageEnv } from '../config/env';
import { createDb } from '../db/client';
import { createLogger } from '../log';
import { createFilesService } from '../modules/files/service';
import { readSeedConfig, SeedConfigError } from '../seed/config-schema';
import { parseSeedCommand, SeedError, seedDatabase } from '../seed/load';
import { createLocalStorageDriver } from '../storage/local-driver';

async function main(): Promise<void> {
  const bootLog = createLogger({ level: 'info' });
  let env;
  let command;
  try {
    env = loadStorageEnv();
    command = parseSeedCommand(process.argv.slice(2));
  } catch (error) {
    if (error instanceof EnvError) {
      bootLog.fatal({ variables: error.variables }, error.message);
    } else if (error instanceof SeedError) {
      bootLog.fatal(error.message);
    } else {
      throw error;
    }
    process.exitCode = 1;
    return;
  }

  const log = createLogger({ level: env.LOG_LEVEL });
  const connection = createDb(env.DATABASE_URL, {
    max: 2,
    applicationName: 'tew-resident-seed',
    // The seed draws pictures inside its transaction, and a second seed waits for the first.
    timeouts: {
      idleInTransactionMs: 120_000,
      lockMs: 60_000,
      statementMs: 65_000,
      queryMs: 70_000,
    },
  });
  try {
    const config = await readSeedConfig(command.configPath);
    const files = createFilesService({
      db: connection.db,
      storage: createLocalStorageDriver(path.resolve(env.UPLOADS_DIR)),
      log,
    });
    const summary = await seedDatabase({ db: connection.db, files }, config, command);
    log.info(
      { ...summary, config: path.basename(command.configPath) },
      summary.seeded ? 'seed complete' : 'database already has a dorm; nothing seeded (--if-empty)',
    );
  } catch (error) {
    if (error instanceof SeedConfigError || error instanceof SeedError) {
      log.fatal(error.message);
    } else {
      log.fatal({ err: error }, 'seed failed');
    }
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

await main();
