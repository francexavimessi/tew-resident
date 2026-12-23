import { rmSync } from 'node:fs';

import { EXTERNAL_BASE_URL, UPLOADS_DIR } from './stack.ts';

/** Removes the e2e pictures. The e2e database stays until the next run, to look into failures. */
export default function globalTeardown(): void {
  if (!EXTERNAL_BASE_URL) rmSync(UPLOADS_DIR, { recursive: true, force: true });
}
