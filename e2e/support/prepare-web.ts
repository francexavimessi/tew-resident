/**
 * Completes the web app's standalone build, as the Docker image does: `next build` leaves
 * `.next/static` (and `public`, if the app has one) out of `.next/standalone`, so copy them beside
 * its server.js. The `e2e` script runs this once before Playwright, because the two web servers
 * of playwright.config.ts share the build. Nothing to do for a stack that already runs
 * (E2E_BASE_URL).
 *
 * Run with Node's type stripping: `node e2e/support/prepare-web.ts`.
 */
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';

import { EXTERNAL_BASE_URL, REPO_ROOT, WEB_STANDALONE_DIR } from './stack.ts';

function copy(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  if (existsSync(from)) cpSync(from, to, { recursive: true });
}

if (!EXTERNAL_BASE_URL) {
  const webDir = path.join(REPO_ROOT, 'apps/web');
  const staticDir = path.join(webDir, '.next/static');
  if (!existsSync(path.join(WEB_STANDALONE_DIR, 'server.js')) || !existsSync(staticDir)) {
    throw new Error(
      'The standalone build of apps/web is missing: run `pnpm --filter @tew-resident/web build`.',
    );
  }
  copy(staticDir, path.join(WEB_STANDALONE_DIR, '.next/static'));
  copy(path.join(webDir, 'public'), path.join(WEB_STANDALONE_DIR, 'public'));
}
