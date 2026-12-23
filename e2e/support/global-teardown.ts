import { rmSync } from 'node:fs';

import { removeMailpit } from './mailpit.ts';
import { EXTERNAL_BASE_URL, UPLOADS_DIR } from './stack.ts';

/** Removes the e2e pictures and mailbox. The e2e database stays until the next run, to look into failures. */
export default function globalTeardown(): void {
  if (EXTERNAL_BASE_URL) return;
  rmSync(UPLOADS_DIR, { recursive: true, force: true });
  // In case start-mailpit.ts was killed before it could.
  removeMailpit();
}
