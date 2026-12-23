/**
 * Where the e2e stack runs. Ports differ from development (web 3000, API 4000) so a dev server can
 * keep running; each can be moved with its environment variable.
 *
 *   browser → proxy :3910 (stands in for Caddy) → /api, /media → API :3912
 *                                               → everything else → web :3911
 *
 * The web app is the artifact the Docker image runs: the standalone server.js of `next build`, with
 * `.next/static` beside it (prepare-web.ts copies it there once, before Playwright starts).
 *
 * The stack is not indexable (SITE_INDEXABLE=false, the default). seo.spec.ts also needs a site
 * that is, so a second API (:3914, SITE_INDEXABLE=true) and a second web (:3913) run beside it on
 * the same database: same build, same data, no second seed.
 *
 * Emails go to a Mailpit of the e2e run (SMTP :3916, its API :3917): a container that
 * start-mailpit.ts runs and removes, or the one E2E_MAILPIT_URL names (CI). The worker sends
 * them (apps/api/dist/worker.js), and runs the background jobs on the e2e database and pictures.
 *
 * Set E2E_BASE_URL to test a stack that is already running (no servers are started then, and the
 * tests that change the database need E2E_DATABASE_URL to point at that stack's database).
 */
import os from 'node:os';
import path from 'node:path';

function portFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new Error(`${name} must be a port number, got "${raw}"`);
  }
  return value;
}

export const HOST = '127.0.0.1';
export const PROXY_PORT = portFromEnv('E2E_PROXY_PORT', 3910);
export const WEB_PORT = portFromEnv('E2E_WEB_PORT', 3911);
export const API_PORT = portFromEnv('E2E_API_PORT', 3912);
export const INDEXABLE_WEB_PORT = portFromEnv('E2E_INDEXABLE_WEB_PORT', 3913);
export const INDEXABLE_API_PORT = portFromEnv('E2E_INDEXABLE_API_PORT', 3914);

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/** Where `next build` (output: 'standalone') puts the web app's server.js in this monorepo. */
export const WEB_STANDALONE_DIR = path.join(REPO_ROOT, 'apps/web/.next/standalone/apps/web');

/** The stack under test: given, or the proxy started by playwright.config.ts. */
export const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || undefined;
export const BASE_URL = EXTERNAL_BASE_URL ?? `http://${HOST}:${PROXY_PORT}`;

/**
 * A web app whose API has SITE_INDEXABLE=true, on the same data: E2E_INDEXABLE_BASE_URL, else the
 * one started by playwright.config.ts. Undefined for an external stack without one (the tests that
 * need it are skipped then).
 */
export const INDEXABLE_BASE_URL =
  process.env.E2E_INDEXABLE_BASE_URL ||
  (EXTERNAL_BASE_URL ? undefined : `http://${HOST}:${INDEXABLE_WEB_PORT}`);

/** The API behind INDEXABLE_BASE_URL: the same origin for a given stack, else the twin's port. */
export const INDEXABLE_API_URL =
  process.env.E2E_INDEXABLE_BASE_URL ||
  (EXTERNAL_BASE_URL ? undefined : `http://${HOST}:${INDEXABLE_API_PORT}`);

/** Not the names and ports of the `mailpit` service in compose.yaml: that one is the developer's. */
export const MAILPIT_CONTAINER = 'tew-resident-e2e-mailpit';
export const MAILPIT_SMTP_PORT = portFromEnv('E2E_MAILPIT_SMTP_PORT', 3916);
export const MAILPIT_HTTP_PORT = portFromEnv('E2E_MAILPIT_HTTP_PORT', 3917);

/** A Mailpit that already runs, e.g. http://127.0.0.1:8025. No container is started then. */
export const EXTERNAL_MAILPIT_URL = process.env.E2E_MAILPIT_URL || undefined;
export const MAILPIT_URL = EXTERNAL_MAILPIT_URL ?? `http://${HOST}:${MAILPIT_HTTP_PORT}`;

/** Where it takes emails: port 1025 of the same host for a given one, unless E2E_SMTP_URL says. */
export const SMTP_URL =
  process.env.E2E_SMTP_URL ||
  (EXTERNAL_MAILPIT_URL
    ? `smtp://${new URL(EXTERNAL_MAILPIT_URL).hostname}:1025`
    : `smtp://${HOST}:${MAILPIT_SMTP_PORT}`);

/** Pictures of the e2e database, emptied at the start of every run. */
export const UPLOADS_DIR =
  process.env.E2E_UPLOADS_DIR || path.join(os.tmpdir(), 'tew-resident-e2e-uploads');

/** The dorm the e2e database is seeded with; the specs read their expected values from it. */
export const SEED_CONFIG_PATH = path.resolve(
  REPO_ROOT,
  process.env.E2E_SEED_CONFIG || 'apps/api/seed/dorm.example.json',
);
