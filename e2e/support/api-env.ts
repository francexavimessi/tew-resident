/**
 * Environment of an e2e API process (production build). start-api.ts runs the main API with it;
 * playwright.config.ts runs a second, indexable API on the same database with it (see
 * INDEXABLE_BASE_URL in stack.ts).
 */
import { e2eDatabaseUrl } from './db.ts';
import { BASE_URL, HOST, UPLOADS_DIR } from './stack.ts';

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
    // Required in production. Made up: this API sends no email (the worker does, T24).
    PUBLIC_SITE_URL: BASE_URL,
    AUTH_HMAC_KEY: 'e2e-only-key-that-protects-nothing-real',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    MAIL_FROM: 'no-reply@example.invalid',
    // Cloudflare's public test key that accepts any token.
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ALLOW_TEST_CAPTCHA: 'true',
    // Never create an admin from a developer's shell variables.
    SEED_ADMIN_EMAIL: '',
    SEED_ADMIN_PASSWORD: '',
    ...(port === undefined ? {} : { HOST, PORT: String(port) }),
  };
}
