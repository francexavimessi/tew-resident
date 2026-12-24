import { type APIRequestContext, expect, type Page } from '@playwright/test';

import {
  checkIn,
  checkOut,
  type CheckedIn,
  createAdmin,
  type Credentials,
  openAs,
  setFirstPassword,
  signedInClient,
  newEmail,
} from './support/accounts.ts';
import { publicRooms } from './support/api.ts';
import { book, cancelGuestBookings, forgetRequests, freeRooms } from './support/bookings.ts';
import { test } from './support/test.ts';

/**
 * The Content-Security-Policy (T34) on the pages of the site. That it blocks nothing in the flows is
 * checked by support/test.ts in every spec; here every page also has a clean console.
 */
let account: Credentials;
let admin: APIRequestContext;
test.beforeAll(async () => {
  account = createAdmin('csp');
  admin = await signedInClient(account);
});
test.afterAll(() => admin.dispose());

/** Those of SettingsTabs.tsx. */
const SETTINGS_TABS = [
  'dorm',
  'places',
  'fees',
  'tags',
  'amenities',
  'booking',
  'visits',
  'payment',
  'bills',
  'notifications',
];

/** Errors of the console and answers of 400 or more from now on. */
function listen(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`error: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => {
    // A prefetch that the next page ends.
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') {
      problems.push(`failed: ${request.url()}`);
    }
  });
  return problems;
}

/** The page has loaded what it wants. The frame of Turnstile never stops asking, so not for long. */
const settled = (page: Page) =>
  page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);

async function expectCleanPages(page: Page, paths: string[]): Promise<void> {
  const problems = listen(page);
  for (const path of paths) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    expect(response?.headers()['content-security-policy'], path).toContain("default-src 'self'");
    await settled(page);
    expect(problems, path).toEqual([]);
  }
}

test('the policy allows nothing but the site itself and Turnstile', async ({ request }) => {
  const policy = async (path: string) =>
    (await request.get(path)).headers()['content-security-policy'] ?? '';
  const [first, second] = [await policy('/rooms'), await policy('/rooms')];
  const nonce = /'nonce-([^']+)'/.exec(first)?.[1] ?? '';
  expect(Buffer.from(nonce, 'base64').length).toBeGreaterThanOrEqual(16);
  expect(second).not.toContain(nonce);
  expect(first.replace(nonce, 'X').split('; ')).toEqual([
    "default-src 'self'",
    "script-src 'self' 'nonce-X' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://challenges.cloudflare.com",
    'frame-src https://challenges.cloudflare.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]);
  // Also the pages that say no. The browser cannot choose the nonce.
  for (const path of ['/no-such-page', '/rooms/no-such-room', '/forbidden']) {
    const response = await request.get(path, {
      headers: { 'content-security-policy': "script-src 'nonce-chosen'" },
    });
    const own = /'nonce-([^']+)'/.exec(response.headers()['content-security-policy'] ?? '')?.[1];
    const html = await response.text();
    expect(own, path).toBeTruthy();
    expect(html.match(/<script(?![^>]*(nonce=|ld\+json))[^>]*>/g), path).toBeNull();
    expect(html, path).toContain(`nonce="${own}"`);
    expect(html, path).not.toContain('nonce="chosen"');
    expect(response.headers()['x-frame-options']).toBe('DENY');
  }
});

// Without an icon a browser asks for /favicon.ico, and its console shows a 404. The headless shell of
// Playwright never asks.
test('every page names an icon, which is there', async ({ request }) => {
  for (const path of ['/', '/login', '/no-such-page']) {
    const html = await (await request.get(path)).text();
    const icon = /<link rel="icon" href="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(icon, path).toBeTruthy();
    const response = await request.get(icon.replaceAll('&amp;', '&'));
    expect(response.status(), icon).toBe(200);
    expect(response.headers()['content-type']).toContain('image/svg+xml');
  }
});

test('a script or frame that somebody smuggles in does not run', async ({
  page,
  blockedByPolicy,
}) => {
  await page.goto('/rooms');
  await page.evaluate(() => {
    const add = (html: string) => {
      document.body.append(document.createRange().createContextualFragment(html));
    };
    add('<script>window.smuggled = "inline"</script>');
    add('<img src="data:," onerror="window.smuggled = \'handler\'">');
    add('<script src="https://example.invalid/x.js"></script>');
    add('<iframe src="https://example.invalid/"></iframe>');
  });
  await expect.poll(() => blockedByPolicy.length).toBeGreaterThanOrEqual(4);
  expect(await page.evaluate(() => 'smuggled' in window)).toBe(false);
  blockedByPolicy.length = 0;
});

test('the public pages have a clean console', async ({ page, request }) => {
  const { floors } = await publicRooms(request);
  const [withPictures] = floors
    .flatMap(({ rooms }) => rooms)
    .filter(({ cover }) => !cover.src.includes('placeholder'));
  const [free] = await freeRooms(request, 1);
  await expectCleanPages(page, [
    '/',
    '/rooms',
    '/rooms?view=plan',
    `/rooms/${withPictures!.number}`,
    `/rooms/${free!.number}/book`,
    '/visit',
    '/privacy',
    '/login',
    '/forgot-password',
    '/verify',
    '/my/bookings',
  ]);
});

test('the pages of a booker and of a resident have a clean console', async ({ page, request }) => {
  await forgetRequests();
  const [room] = await freeRooms(request, 1);
  let resident: CheckedIn | undefined;
  try {
    await book(page, room!.number, newEmail('csp'));
    await expectCleanPages(page, ['/my/bookings', '/rooms']);
    resident = await checkIn(admin, 'csp-resident');
    await openAs(page, await setFirstPassword(resident), '/resident');
    await expectCleanPages(page, ['/resident', '/my/account', '/']);
  } finally {
    if (resident) await checkOut(admin, resident);
    await cancelGuestBookings(admin);
  }
});

test('the pages of the back office have a clean console', async ({ page }) => {
  await openAs(page, account, '/admin');
  await expectCleanPages(page, [
    '/admin',
    '/admin/rooms',
    '/admin/rooms/types',
    '/admin/rooms/archived',
    '/admin/bookings',
    '/admin/visits',
    '/admin/residents',
    '/admin/blocklist',
    ...SETTINGS_TABS.map((tab) => `/admin/settings?tab=${tab}`),
    '/admin/users',
    '/admin/notifications',
  ]);
  // And from page to page without loading them again.
  const problems = listen(page);
  await page.goto('/admin');
  const links = page.getByRole('navigation').getByRole('link');
  await expect(links.first()).toBeVisible();
  const hrefs = await links.evaluateAll((all) => all.map((link) => link.getAttribute('href')));
  const menu = [...new Set(hrefs)].filter((href) => href?.startsWith('/admin/'));
  expect(menu.length).toBeGreaterThanOrEqual(7);
  for (const href of menu) {
    await page.locator(`nav a[href="${href}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`${href}(\\?|$)`));
    await settled(page);
  }
  expect(problems).toEqual([]);
});
