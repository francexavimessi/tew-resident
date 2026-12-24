import { type APIRequestContext, expect, type Page } from '@playwright/test';

import { createAdmin, newEmail, signedInClient } from './support/accounts.ts';
import {
  cancelGuestBookings,
  codeField,
  codeFor,
  fillBooking,
  forgetRequests,
  freeRooms,
  heading,
  sendBooking,
} from './support/bookings.ts';
import { test } from './support/test.ts';
import {
  cancelGuestVisits,
  fillVisit,
  roomBox,
  sendVisit,
  SENT,
  slotRadio,
  visitSlots,
} from './support/visits.ts';

/** The browser inside the LINE app, on a small phone (AC-57). */
test.use({
  viewport: { width: 360, height: 740 },
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Line/14.19.1/IAB',
});

let admin: APIRequestContext;
test.beforeAll(async () => {
  admin = await signedInClient(createAdmin());
});
test.beforeEach(forgetRequests);
test.afterEach(async () => {
  await cancelGuestBookings(admin);
  await cancelGuestVisits(admin);
});
test.afterAll(() => admin.dispose());

async function fits(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBeLessThanOrEqual(0);
}

test('books in the browser of LINE, through a reload and a closed page (AC-57)', async ({
  page,
  context,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail('line');
  await fillBooking(page, number, email);
  await fits(page);

  // A reload before sending: what was typed is still there, the consent is asked again.
  await page.reload();
  await expect(page.getByLabel('ชื่อ-นามสกุล')).not.toHaveValue('');
  await expect(page.getByRole('checkbox', { name: /ยินยอม/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /ยินยอม/ }).check();
  await sendBooking(page);
  await fits(page);

  await page.reload();
  await expect(codeField(page)).toBeVisible();
  // LINE closes the page while the mail app is open; the link in the chat opens it anew.
  const path = page.url();
  const reopened = await context.newPage();
  await page.close();
  await reopened.goto(path);
  await expect(codeField(reopened)).toBeVisible();

  const code = await codeFor(email);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await reopened.evaluate(
    (text) => navigator.clipboard.writeText(text),
    `${code.slice(0, 3)} ${code.slice(3)}`,
  );
  await codeField(reopened).focus();
  await reopened.keyboard.press('ControlOrMeta+v');
  await expect(codeField(reopened)).toHaveValue(code);
  await reopened.getByRole('button', { name: 'ยืนยันอีเมล' }).click();
  await expect(heading(reopened, `ส่งคำขอจองห้อง ${number} แล้ว`)).toBeVisible();
  expect(reopened.url()).toBe(path);
  await fits(reopened);

  await reopened.goto('/my/bookings');
  await expect(heading(reopened, `จองห้อง ${number}`)).toBeVisible();
  await fits(reopened);
});

test('asks for a viewing in the browser of LINE, through a reload and a closed page (AC-57)', async ({
  page,
  context,
  request,
}) => {
  const rooms = (await freeRooms(request, 2)).map(({ number }) => number);
  const free = (await visitSlots(request)).filter(({ remaining }) => remaining > 0);
  const { startsAt } = free.at(-1)!;
  const email = newEmail('line');
  await fillVisit(page, { rooms, startsAt, email });
  await fits(page);

  // A reload before sending: everything is as it was, but the consent is asked again.
  await page.reload();
  for (const number of rooms) await expect(roomBox(page, number)).toBeChecked();
  await expect(slotRadio(page, startsAt)).toBeChecked();
  await expect(page.getByLabel('ชื่อ-นามสกุล')).not.toHaveValue('');
  await expect(page.getByRole('checkbox', { name: /ยินยอม/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /ยินยอม/ }).check();
  await sendVisit(page);
  await fits(page);

  const path = page.url();
  const reopened = await context.newPage();
  await page.close();
  await reopened.goto(path);
  await expect(codeField(reopened)).toBeVisible();
  await codeField(reopened).fill(await codeFor(email));
  await reopened.getByRole('button', { name: 'ยืนยันอีเมล' }).click();
  await expect(heading(reopened, SENT)).toBeVisible();
  expect(reopened.url()).toBe(path);
  await expect(reopened.getByRole('link', { name: `จองห้อง ${rooms[1]}` })).toBeVisible();
  await fits(reopened);
});
