/**
 * `test` for every spec: Playwright's own, and each test also fails when the browser blocked
 * something because of the Content-Security-Policy, in whatever window the test opened.
 */
import { type Browser, type ConsoleMessage, expect, test as playwright } from '@playwright/test';

import { BASE_URL, INDEXABLE_BASE_URL } from './stack.ts';

/** What Chromium says about a blocked script, style, picture, frame or request. */
const isViolation = (message: ConsoleMessage) =>
  message.text().includes('Content Security Policy') &&
  // Not what the frame of Turnstile says about Cloudflare's own policy.
  [BASE_URL, INDEXABLE_BASE_URL].some((site) => site && message.page()?.url().startsWith(site)) &&
  !message.location().url.startsWith('https://challenges.cloudflare.com/cdn-cgi/');

export const test = playwright.extend<
  { blockedByPolicy: string[] },
  { browser: Browser; allBlocked: string[] }
>({
  allBlocked: [
    async ({ browser }, use) => {
      const blocked: string[] = [];
      const newContext = browser.newContext.bind(browser);
      // Also the contexts that a spec opens itself, for a second person.
      browser.newContext = async (options) => {
        const context = await newContext(options);
        context.on('console', (message) => {
          if (isViolation(message)) blocked.push(`${message.page()?.url()}: ${message.text()}`);
        });
        return context;
      };
      await use(blocked);
      browser.newContext = newContext;
    },
    { scope: 'worker', auto: true },
  ],
  /** Empty it in a test that lets the policy block something on purpose. */
  blockedByPolicy: [
    async ({ allBlocked }, use) => {
      allBlocked.length = 0;
      await use(allBlocked);
      expect(allBlocked, 'blocked by the Content-Security-Policy').toEqual([]);
    },
    { auto: true },
  ],
});
