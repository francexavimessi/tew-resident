import { defineConfig, devices } from '@playwright/test';

import { BASE_URL } from './support/stack.ts';

/**
 * smoke-prod-like.spec.ts, against the production stack of scripts/prod-smoke.sh, which starts this
 * with SMOKE_BROWSER=1 and sets the environment. `pnpm --filter @tew-resident/e2e e2e:prod-like`
 *
 *   E2E_BASE_URL       https:// and the domain of the stack, which nobody has to own
 *   E2E_HTTPS          where Caddy really listens, 127.0.0.1:<port>
 *   E2E_MAILPIT_URL    the API of the Mailpit that gets the emails
 *   E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD
 */
const { E2E_HTTPS: listener = '' } = process.env;
if (!BASE_URL.startsWith('https://') || !/^127\.0\.0\.1:\d+$/.test(listener)) {
  throw new Error('This suite is started by scripts/prod-smoke.sh with SMOKE_BROWSER=1.');
}

export default defineConfig({
  testDir: '.',
  testMatch: 'smoke-prod-like.spec.ts',
  outputDir: 'test-results',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
    // Caddy signs the certificate itself (`tls internal`).
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: [`--host-resolver-rules=MAP ${new URL(BASE_URL).host}:443 ${listener}`],
    },
  },
});
