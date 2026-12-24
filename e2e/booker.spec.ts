import { type APIRequestContext, expect, type Page } from '@playwright/test';

import { createAdmin, newEmail, signedInClient } from './support/accounts.ts';
import {
  book,
  cancelGuestBookings,
  codeField,
  codeFor,
  enterCode,
  forgetRequests,
  freeRooms,
  heading,
} from './support/bookings.ts';
import { linkIn, mailsTo, waitForMail } from './support/mailpit.ts';
import { test } from './support/test.ts';

let admin: APIRequestContext;
test.beforeAll(async () => {
  admin = await signedInClient(createAdmin());
});
test.beforeEach(forgetRequests);
test.afterEach(() => cancelGuestBookings(admin));
test.afterAll(() => admin.dispose());

async function lookUp(page: Page, email: string): Promise<void> {
  await page.goto('/my/bookings');
  await page.getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await page.getByRole('button', { name: 'ส่งรหัสไปที่อีเมล' }).click({ timeout: 20_000 });
  await expect(codeField(page)).toBeVisible();
}
/** Generated ids and the masked address aside, which follow from what was typed. */
const markup = async (page: Page, email: string) =>
  (await page.getByRole('main').innerHTML())
    .replaceAll(/(id|for|aria-[a-z]+)="[^"]*"/g, '')
    .replaceAll(/\d+ (นาที|วินาที)/g, '')
    .replaceAll(`${email.slice(0, 2)}***`, '***');

test('the lookup says the same for every email; only the inbox tells (AC-48, R16)', async ({
  page,
  browser,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const known = newEmail('known');
  const unknown = newEmail('knowx');
  const guest = await (await browser.newContext()).newPage();
  await book(guest, room!.number, known);
  await guest.context().close();

  await lookUp(page, unknown);
  await expect(page.getByRole('main')).toContainText('ถ้ามีรายการ เราส่งรหัสไปที่อีเมลแล้ว');
  const without = await markup(page, unknown);
  await page.getByRole('button', { name: 'ใช้อีเมลอื่น' }).click();
  await lookUp(page, known);
  expect(await markup(page, known)).toBe(without);

  await enterCode(page, await codeFor(known, 2));
  await expect(heading(page, `จองห้อง ${room!.number}`)).toBeVisible();
  expect(await mailsTo(unknown)).toEqual([]);

  // The session ends on this device.
  await page.getByRole('button', { name: 'ออกจากระบบผู้จอง' }).click();
  await expect(page.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL('/my/bookings');
  await expect(page.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
});

test('the link of a lookup email opens the items, also for the tab that waits', async ({
  page,
  context,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const email = newEmail('guest');
  await book(page, room!.number, email);
  await page.context().clearCookies();
  await lookUp(page, email);
  const mail = await waitForMail(email, { subject: 'รหัสยืนยัน', count: 2 });

  const tab = await context.newPage();
  await tab.goto(linkIn(mail, '/verify'));
  await expect(tab).toHaveURL('/my/bookings');
  await expect(heading(tab, `จองห้อง ${room!.number}`)).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(heading(page, `จองห้อง ${room!.number}`)).toBeVisible();

  // The session is gone while the page is open: the lookup again, and no login page.
  await context.clearCookies();
  await page.getByRole('button', { name: `ยกเลิกการจองห้อง ${room!.number}` }).click();
  await page.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(page.getByText('หมดเวลาดูรายการแล้ว')).toBeVisible();
  await expect(page).toHaveURL('/my/bookings');
});

test('no page of a booker is indexed or cached', async ({ request }) => {
  for (const path of ['/my/bookings', '/verify', '/visit']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).toMatch(/<meta name="robots" content="noindex/);
    expect(response.headers()['cache-control'], path).toMatch(/no-store/);
  }
});
