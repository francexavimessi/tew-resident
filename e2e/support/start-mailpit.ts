/**
 * webServer command (playwright.config.ts): runs Mailpit, the image of compose.yaml, in a container
 * of its own that only this machine can reach, and removes it at the end. Uses `docker run`, so
 * docker compose is not needed.
 *
 * Run with Node's type stripping: `node e2e/support/start-mailpit.ts`.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { removeMailpit } from './mailpit.ts';
import {
  HOST,
  MAILPIT_CONTAINER,
  MAILPIT_HTTP_PORT,
  MAILPIT_SMTP_PORT,
  REPO_ROOT,
} from './stack.ts';

const compose = readFileSync(path.join(REPO_ROOT, 'compose.yaml'), 'utf8');
const image = /^\s*image: (axllent\/mailpit:\S+)$/m.exec(compose)?.[1];
if (!image) throw new Error('compose.yaml has no axllent/mailpit image');

// Left by a run that was killed.
removeMailpit();
const container = spawn(
  'docker',
  [
    ...['run', '--rm', '--name', MAILPIT_CONTAINER],
    ...['-p', `${HOST}:${MAILPIT_SMTP_PORT}:1025`],
    ...['-p', `${HOST}:${MAILPIT_HTTP_PORT}:8025`],
    image,
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
container.on('error', (error) => {
  console.error(`e2e needs Docker for Mailpit, or E2E_MAILPIT_URL: ${error.message}`);
  process.exit(1);
});
container.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    removeMailpit();
    process.exit(0);
  });
}
