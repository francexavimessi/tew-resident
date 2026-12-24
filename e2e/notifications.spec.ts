import { type APIRequestContext, expect, type Page } from '@playwright/test';

import type { Settings } from '../packages/shared/src/schemas/settings.ts';
import {
  createAdmin,
  type Credentials,
  newEmail,
  openAs,
  signedInClient,
} from './support/accounts.ts';
import { restoreDorm } from './support/admin-bookings.ts';
import { book, changeSettings, forgetRequests, freeRooms } from './support/bookings.ts';
import { withE2eDb } from './support/db.ts';
import { waitForMail } from './support/mailpit.ts';
import { drawJpeg } from './support/pictures.ts';
import { test } from './support/test.ts';
import { askToVisit, cancelGuestVisits, visitSlots } from './support/visits.ts';

/** What the dorm hears about a booking or a viewing: the bell and an email (AC-32). */
const PREFIX = 'bell';
let account: Credentials;
let admin: APIRequestContext;
let notifyEmail: Settings['adminNotifyEmail'];

test.beforeAll(async () => {
  // New, so that its bell holds only what happens here.
  account = createAdmin('bell');
  admin = await signedInClient(account);
  const settings = (await (await admin.get('/api/admin/settings')).json()) as { data: Settings };
  notifyEmail = settings.data.adminNotifyEmail;
});
test.beforeEach(forgetRequests);
test.afterEach(async () => {
  await changeSettings(admin, { adminNotifyEmail: notifyEmail });
  await cancelGuestVisits(admin);
  await restoreDorm(admin, PREFIX);
});
test.afterAll(() => admin.dispose());

test('AC-28: the health check sees the worker', async ({ request }) => {
  const health = async () => {
    const res = await request.get('/api/health');
    return [res.status(), ((await res.json()) as { jobs?: string }).jobs];
  };
  await expect.poll(health).toEqual([200, 'ok']);
});

const bellOf = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: /^การแจ้งเตือน/ });

/** The back office is open, and nobody touches it: the bell asks every 30 seconds by itself. */
async function openBackOffice(page: Page): Promise<string> {
  const mailbox = newEmail('dorm');
  await changeSettings(admin, { adminNotifyEmail: mailbox });
  await withE2eDb((db) =>
    db.query(
      'DELETE FROM notifications WHERE recipient_user_id = (SELECT id FROM users WHERE email = $1)',
      [account.email],
    ),
  );
  await openAs(page, account, '/admin');
  await expect(bellOf(page)).toHaveAccessibleName('การแจ้งเตือน');
  return mailbox;
}
const rises = (page: Page, count: number) =>
  expect(bellOf(page)).toHaveAccessibleName(`การแจ้งเตือน ยังไม่อ่าน ${count} รายการ`, {
    timeout: 40_000,
  });
/** Presses the notification, which must open this very booking or viewing. */
async function follow(
  page: Page,
  title: string,
  email: string,
  list: 'bookings' | 'visits' = 'bookings',
): Promise<void> {
  await bellOf(page).click();
  await page
    .getByRole('region', { name: 'การแจ้งเตือนล่าสุด' })
    .getByRole('link', { name: new RegExp(title) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/${list}\\?id=[0-9a-f-]{36}$`));
  await expect(page.getByRole('dialog')).toContainText(email);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('a new booking reaches the open back office and the mailbox (AC-32)', async ({
  page,
  browser,
  request,
}) => {
  test.slow();
  const mailbox = await openBackOffice(page);
  const [room] = await freeRooms(request, 1);
  const email = newEmail(PREFIX);
  const booker = await (await browser.newContext()).newPage();
  await book(booker, room!.number, email);
  await rises(page, 1);
  const title = `มีการจองใหม่ ห้อง ${room!.number}`;
  await follow(page, title, email);
  await expect(bellOf(page)).toHaveAccessibleName('การแจ้งเตือน');
  await waitForMail(mailbox, { subject: title });
  await booker.context().close();
});

test('so do its slip and its cancellation, and each opens that booking (AC-32)', async ({
  page,
  browser,
  request,
}) => {
  test.slow();
  const mailbox = await openBackOffice(page);
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail(PREFIX);
  const booker = await (await browser.newContext()).newPage();
  await book(booker, number, email);
  await booker.goto('/my/bookings');
  await booker.getByLabel(/แนบสลิป/).setInputFiles(await drawJpeg(booker, 'slip.jpg', '#0a5fb4'));
  await booker.getByRole('button', { name: 'ส่งสลิป' }).click();
  await expect(booker.getByText(`ส่งสลิปของห้อง ${number} แล้ว`)).toBeVisible();
  await booker.getByRole('button', { name: `ยกเลิกการจองห้อง ${number}` }).click();
  await booker.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(booker.getByText('คุณยกเลิกเอง')).toBeVisible();
  await booker.context().close();

  // With the one of the booking itself.
  await rises(page, 3);
  for (const title of [`มีสลิปมัดจำใหม่ ห้อง ${number}`, `ผู้จองยกเลิกการจอง ห้อง ${number}`]) {
    await follow(page, title, email);
    await waitForMail(mailbox, { subject: title });
  }
  await expect(bellOf(page)).toHaveAccessibleName('การแจ้งเตือน ยังไม่อ่าน 1 รายการ');
});

test('a new viewing and its cancellation by the guest do too, whatever day it is on (AC-32)', async ({
  page,
  browser,
  request,
}) => {
  test.slow();
  const mailbox = await openBackOffice(page);
  const [room] = await freeRooms(request, 1);
  const email = newEmail(PREFIX);
  // Not of today, which the page shows by itself.
  const { startsAt } = (await visitSlots(request)).filter(({ remaining }) => remaining > 0).at(-1)!;
  const guest = await (await browser.newContext()).newPage();
  await askToVisit(guest, { rooms: [room!.number], startsAt, email });
  await rises(page, 1);
  await follow(page, 'มีนัดดูห้องใหม่', email, 'visits');
  await waitForMail(mailbox, { subject: 'มีนัดดูห้องใหม่' });

  await guest.goto('/my/bookings');
  await guest.getByRole('button', { name: 'ยกเลิกนัดดูห้อง' }).click();
  await guest.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(guest.getByText('คุณยกเลิกเอง')).toBeVisible();
  await guest.context().close();
  await rises(page, 1);
  await follow(page, 'ยกเลิกนัดดูห้อง', email, 'visits');
  await waitForMail(mailbox, { subject: 'ยกเลิกนัดดูห้อง' });
});
