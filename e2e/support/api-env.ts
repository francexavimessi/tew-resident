/**
 * Environment of an e2e API process (production build). start-api.ts runs the main API with it;
 * playwright.config.ts runs a second, indexable API on the same database with it (see
 * INDEXABLE_BASE_URL in stack.ts).
 */
import { e2eDatabaseUrl } from './db.ts';
import { HOST, UPLOADS_DIR } from './stack.ts';

export function apiEnvironment({
  siteIndexable,
  port,
}: {
  /** SITE_INDEXABLE of this API, the one switch for robots.txt and noindex (plan A5). */
  siteIndexable: boolean;
  port?: number;
}): Record<string, string> {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: e2eDatabaseUrl(),
    UPLOADS_DIR,
    LOG_LEVEL: process.env.E2E_API_LOG_LEVEL || 'warn',
    SITE_INDEXABLE: String(siteIndexable),
    // Never create an admin from a developer's shell variables.
    SEED_ADMIN_EMAIL: '',
    SEED_ADMIN_PASSWORD: '',
    ...(port === undefined ? {} : { HOST, PORT: String(port) }),
  };
}
