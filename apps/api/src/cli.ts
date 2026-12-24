/**
 * Command line of the API image: `node dist/cli.js <command>` (plan A6), or `pnpm cli <command>`
 * in development. Exit codes come from the commands; an unknown command is 2.
 *
 *   migrate          applies pending migrations (cli/migrate.ts)
 *   seed             loads a dorm into an empty database (cli/seed.ts)
 *   admin-create     creates an ADMIN account (cli/admin-create.ts)
 *   jobs run <job>   runs a background job once, now (cli/jobs.ts)
 *
 * T13 adds health-wait here.
 */
import { adminCreate } from './cli/admin-create';
import { jobs } from './cli/jobs';
import { migrate } from './cli/migrate';
import { seed } from './cli/seed';

const COMMANDS: Record<string, (args: string[]) => Promise<number>> = {
  migrate: () => migrate(),
  seed: (args) => seed(args),
  'admin-create': (args) => adminCreate(args),
  jobs: (args) => jobs(args),
};

const [name = '', ...args] = process.argv.slice(2);
const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
if (command) {
  process.exitCode = await command(args);
} else {
  process.stderr.write(`Commands: ${Object.keys(COMMANDS).join(', ')}\n`);
  process.exitCode = 2;
}
