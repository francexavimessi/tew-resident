import { expect, type Page } from '@playwright/test';

import { fillLogin, newEmail } from './support/accounts.ts';
import {
  codeFor,
  enterCode,
  fillBooking,
  GUEST_NAME,
  heading,
  sendBooking,
} from './support/bookings.ts';
import { linkIn, waitForMail } from './support/mailpit.ts';
import { drawJpeg } from './support/pictures.ts';
import { test } from './support/test.ts';

/**
 * The whole story over https, as on the real server (T34): playwright.prod-like.config.ts. Only what
 * a person has: the pages and the emails, no other way into the API or the database.
 */
const { E2E_ADMIN_EMAIL: adminEmail = '', E2E_ADMIN_PASSWORD: adminPassword = '' } = process.env;

const dialog = (page: Page) => page.getByRole('dialog');
const press = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name, exact: true }).click();
const said = (page: Page, text: string) =>
  expect(page.getByRole('main').getByRole('status').filter({ hasText: text })).toBeVisible();
const statusOf = async (page: Page, room: string) => {
  await page.goto('/rooms?view=plan');
  return page.locator(`main a[href="/rooms/${room}"] [data-status]`);
};
/** The cookie of this name: the browser keeps it for https and this very host only. */
const expectSafeCookie = async (page: Page, name: string) => {
  const cookie = (await page.context().cookies()).find((known) => known.name === name);
  expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
};

test('a guest books, the dorm approves and checks in, and the resident logs in', async ({
  page,
  browser,
}) => {
  await page.goto('/rooms?view=plan');
  const free = page.locator('main a[href^="/rooms/"]').filter({
    has: page.locator('[data-status="AVAILABLE"]'),
  });
  const room = (await free.first().getAttribute('href'))!.replace('/rooms/', '');
  const email = newEmail('smoke');

  // The back office is open before anything happens.
  const office = await (await browser.newContext()).newPage();
  await office.goto('/login?next=/admin');
  await fillLogin(office, { email: adminEmail, password: adminPassword });
  await expect(office).toHaveURL('/admin');
  await expectSafeCookie(office, '__Host-tr_session');

  await fillBooking(page, room, email);
  await sendBooking(page);
  await enterCode(page, await codeFor(email));
  await expect(heading(page, `ส่งคำขอจองห้อง ${room} แล้ว`)).toBeVisible();
  await expectSafeCookie(page, '__Host-tr_booker');
  await page.goto('/my/bookings');
  await expect(heading(page, `จองห้อง ${room}`)).toBeVisible();
  await page.getByLabel(/แนบสลิป/).setInputFiles(await drawJpeg(page, 'slip.jpg', '#0a5fb4'));
  await page.getByRole('button', { name: 'ส่งสลิป' }).click();
  await expect(page.getByText(`ส่งสลิปของห้อง ${room} แล้ว`)).toBeVisible();
  await expect(await statusOf(page, room)).toHaveText('ติดจอง');

  // The bell rises by itself; it asks every 30 seconds.
  const bell = office.getByRole('banner').getByRole('button', { name: /^การแจ้งเตือน/ });
  await expect(bell).toHaveAccessibleName(/ยังไม่อ่าน/, { timeout: 40_000 });
  await bell.click();
  await office
    .getByRole('region', { name: 'การแจ้งเตือนล่าสุด' })
    .getByRole('link', { name: new RegExp(`มีการจองใหม่ ห้อง ${room}`) })
    .click();
  await expect(dialog(office)).toContainText(GUEST_NAME);
  const slip = dialog(office).getByRole('img', { name: /สลิป/ });
  await expect
    .poll(() => slip.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await press(office, 'อนุมัติ');
  await press(office, 'ยืนยันอนุมัติ');
  await said(office, `อนุมัติการจองห้อง ${room} แล้ว`);
  await waitForMail(email, { subject: 'ได้รับอนุมัติแล้ว' });

  await office.goto('/admin/bookings?status=APPROVED');
  await office
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^ห้อง ${room} `) })
    .first()
    .click();
  await press(office, 'เช็กอิน');
  await dialog(office).getByLabel('เลขมิเตอร์น้ำเริ่มต้น').fill('10');
  await dialog(office).getByLabel('เลขมิเตอร์ไฟเริ่มต้น').fill('100');
  await press(office, 'เช็กอิน');
  await said(office, `เช็กอินห้อง ${room} แล้ว`);
  await expect(await statusOf(page, room)).toHaveText('ไม่ว่าง');

  // Another device: the resident has only the email.
  const phone = await (await browser.newContext()).newPage();
  const password = 'smoke resident password';
  await phone.goto(linkIn(await waitForMail(email, { subject: 'ตั้งรหัสผ่าน' }), '/set-password'));
  await phone.getByLabel('รหัสผ่านใหม่', { exact: true }).fill(password);
  await phone.getByLabel('รหัสผ่านใหม่อีกครั้ง').fill(password);
  await phone.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
  await expect(phone).toHaveURL('/resident');
  await phone.context().clearCookies();
  await phone.goto('/login?next=/resident');
  await fillLogin(phone, { email, password });
  await expect(phone).toHaveURL('/resident');
  await expect(phone.getByText(`ห้อง ${room}`, { exact: true })).toBeVisible();

  await office.context().close();
  await phone.context().close();
});

test('the dorm adds a picture to a room, and visitors see it', async ({ page }) => {
  await page.goto('/rooms?view=plan');
  const link = page.locator('main a[href^="/rooms/"]').last();
  const room = (await link.getAttribute('href'))!.replace('/rooms/', '');
  await page.goto('/login?next=/admin/rooms');
  await fillLogin(page, { email: adminEmail, password: adminPassword });
  await expect(page).toHaveURL('/admin/rooms');
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^ห้อง ${room} `) })
    .click();
  await press(page, 'รูปของห้อง');
  await dialog(page)
    .getByLabel('เพิ่มรูป', { exact: true })
    .setInputFiles(await drawJpeg(page, 'view.jpg', '#6b237a'));
  await expect(dialog(page).getByRole('status').filter({ hasText: 'เพิ่มรูปแล้ว 1 รูป' })).toBeVisible();

  await page.goto(`/rooms/${room}`);
  const picture = page
    .getByRole('list', { name: `รูปห้อง ${room}` })
    .getByRole('img')
    .first();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
});
