import { defineConfig, devices } from '@playwright/test';

import { apiEnvironment } from './support/api-env.ts';
import { e2eDatabaseUrl } from './support/db.ts';
import {
  API_PORT,
  BASE_URL,
  EXTERNAL_BASE_URL,
  EXTERNAL_MAILPIT_URL,
  HOST,
  INDEXABLE_API_PORT,
  INDEXABLE_WEB_PORT,
  MAILPIT_URL,
  PROXY_PORT,
  REPO_ROOT,
  WEB_PORT,
  WEB_STANDALONE_DIR,
} from './support/stack.ts';

const api = `http://${HOST}:${API_PORT}`;
const web = `http://${HOST}:${WEB_PORT}`;
const indexableApi = `http://${HOST}:${INDEXABLE_API_PORT}`;
const indexableWeb = `http://${HOST}:${INDEXABLE_WEB_PORT}`;
/** The standalone server.js: where it listens, and Turnstile's site key that always passes. */
const webEnvironment = (port: number) => ({
  HOSTNAME: HOST,
  PORT: String(port),
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  ALLOW_TEST_CAPTCHA: 'true',
});

/**
 * End-to-end tests of the production builds (plan T8): `pnpm test:e2e` builds the API and the web
 * app, prepare-web.ts completes the standalone web build, then Playwright starts them on their own
 * ports with a seeded `_e2e` database (see support/stack.ts). Not part of `pnpm test`.
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  // Needs the production stack: playwright.prod-like.config.ts.
  testIgnore: 'smoke-prod-like.spec.ts',
  outputDir: 'test-results',
  // Some tests change the database (AC-4, AC-5): one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalTeardown: './support/global-teardown.ts',
  use: {
    baseURL: BASE_URL,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: EXTERNAL_BASE_URL
    ? undefined
    : [
        ...(EXTERNAL_MAILPIT_URL
          ? []
          : [
              {
                name: 'mailpit',
                command: 'node e2e/support/start-mailpit.ts',
                cwd: REPO_ROOT,
                url: `${MAILPIT_URL}/readyz`,
                // The first run on a machine downloads the image.
                timeout: 180_000,
                reuseExistingServer: false,
                // Time to remove the container; the default is SIGKILL.
                gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
              },
            ]),
        {
          name: 'api',
          command: 'node e2e/support/start-api.ts',
          cwd: REPO_ROOT,
          url: `${api}/api/health/live`,
          // Migrating and seeding (with its pictures) comes first.
          timeout: 180_000,
          reuseExistingServer: false,
          env: { E2E_DATABASE_URL: e2eDatabaseUrl() },
          stdout: 'pipe',
          stderr: 'pipe',
        },
        {
          // Sends the emails and runs the background jobs: the API does neither itself.
          name: 'worker',
          command: 'node dist/worker.js',
          cwd: `${REPO_ROOT}/apps/api`,
          // Its log says when it is ready, on the level info.
          env: { ...apiEnvironment({ siteIndexable: false }), LOG_LEVEL: 'info' },
          wait: { stdout: /worker started/ },
          timeout: 30_000,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
          stderr: 'pipe',
        },
        {
          name: 'web',
          command: 'node server.js',
          cwd: WEB_STANDALONE_DIR,
          url: `${web}/healthz`,
          timeout: 60_000,
          reuseExistingServer: false,
          // The browser's origin: the proxy, as Caddy's domain in production.
          env: { ...webEnvironment(WEB_PORT), API_INTERNAL_URL: api, PUBLIC_SITE_URL: BASE_URL },
          stderr: 'pipe',
        },
        // The indexable twin for seo.spec.ts (SITE_INDEXABLE=true): the same builds on the database
        // the main API has just seeded (web servers start one after another, in this order).
        {
          name: 'api-indexable',
          command: 'node dist/server.js',
          cwd: `${REPO_ROOT}/apps/api`,
          url: `${indexableApi}/api/health/live`,
          timeout: 30_000,
          reuseExistingServer: false,
          env: apiEnvironment({ siteIndexable: true, port: INDEXABLE_API_PORT }),
          stderr: 'pipe',
        },
        {
          name: 'web-indexable',
          command: 'node server.js',
          cwd: WEB_STANDALONE_DIR,
          url: `${indexableWeb}/healthz`,
          timeout: 60_000,
          reuseExistingServer: false,
          env: {
            ...webEnvironment(INDEXABLE_WEB_PORT),
            API_INTERNAL_URL: indexableApi,
            PUBLIC_SITE_URL: indexableWeb,
          },
          stderr: 'pipe',
        },
        {
          name: 'proxy',
          command: 'node e2e/support/proxy.ts',
          cwd: REPO_ROOT,
          url: `${BASE_URL}/api/health/live`,
          timeout: 15_000,
          reuseExistingServer: false,
          env: {
            E2E_PROXY_PORT: String(PROXY_PORT),
            E2E_WEB_PORT: String(WEB_PORT),
            E2E_API_PORT: String(API_PORT),
          },
        },
      ],
});
