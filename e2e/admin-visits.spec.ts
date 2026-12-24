import { type APIRequestContext, expect, type Page } from '@playwright/test';

import {
  createAdmin,
  type Credentials,
  newEmail,
  openAs,
  post,
  signedInClient,
} from './support/accounts.ts';
import { restoreDorm } from './support/admin-bookings.ts';
import { publicRoom } from './support/api.ts';
import {
  bangkokToday,
  forgetRequests,
  freeRooms,
  GUEST_NAME,
  heading,
} from './support/bookings.ts';
import { withE2eDb } from './support/db.ts';
import { linkIn, waitForMail } from './support/mailpit.ts';
import { test } from './support/test.ts';
import {
  askToVisit,
  cancelGuestVisits,
  chooseSlot,
  daysAgo,
  makeVisit,
  slotRadio,
  visitSlots,
  withSchedule,
} from './support/visits.ts';

/** The viewings of the back office (T32). What the bell says is in notifications.spec.ts. */
const PREFIX = 'avs';
const guest = () => newEmail(PREFIX);
let account: Credentials;
let admin: APIRequestContext;

test.beforeAll(async () => {
  account = createAdmin('visits');
  admin = await signedInClient(account);
});
test.beforeEach(forgetRequests);
test.afterEach(async () => {
  await cancelGuestVisits(admin);
  await restoreDorm(admin, PREFIX);
});
test.afterAll(() => admin.dispose());

const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const said = (page: Page, text: string) =>
  expect(page.getByRole('main').getByRole('status').filter({ hasText: text })).toBeVisible();
const row = (page: Page, name: string) =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: name });
const openRow = (page: Page, name: string) => row(page, name).getByRole('button').click();
const dayOf = (startsAt: string) =>
  new Date(startsAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const timeOf = (startsAt: string) =>
  new Date(startsAt).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
  });
const numbersOf = async (request: APIRequestContext, count: number) =>
  (await freeRooms(request, count)).map(({ number }) => number);
/** Free slots of tomorrow and later: none of them starts while a test runs. */
const freeSlots = async (request: APIRequestContext) =>
  (await visitSlots(request))
    .filter(({ remaining, startsAt }) => remaining > 0 && dayOf(startsAt) > bangkokToday())
    .map(({ startsAt }) => startsAt);
const bookingsOf = (email: string) =>
  withE2eDb(async (db) => {
    const { rows } = await db.query<{ status: string; source: string }>(
      'SELECT status, source FROM bookings WHERE contact_email = $1',
      [email],
    );
    return rows;
  });

test('confirms, moves and cancels a viewing, and the guest hears of each (AC-56)', async ({
  page,
  request,
}) => {
  test.slow();
  await withSchedule(admin, { capacityPerSlot: 1 }, async () => {
    const [first, second, third] = await freeSlots(request);
    const rooms = await numbersOf(request, 2);
    const email = guest();
    await askToVisit(page, { rooms, startsAt: first!, email });
    await makeVisit({ rooms, startsAt: second!, email: guest(), name: 'สมชาย ทดสอบ' });
    await page.context().clearCookies();

    await openAs(page, account, `/admin/visits?date=${dayOf(first!)}`);
    const rows = page.getByRole('main').getByRole('listitem').getByRole('button');
    await expect(rows).toHaveText([
      new RegExp(`^${timeOf(first!)}–.*${GUEST_NAME}$`),
      new RegExp(`^${timeOf(second!)}–.*สมชาย ทดสอบ$`),
    ]);
    await expect(row(page, GUEST_NAME)).toContainText('รอหอพักยืนยัน');
    await openRow(page, GUEST_NAME);
    await expect(dialog(page)).toContainText(email);
    for (const number of rooms) await expect(dialog(page)).toContainText(`ห้อง ${number}`);
    // It has not begun.
    await expect(button(page, 'มาแล้ว')).toHaveCount(0);
    await expect(button(page, 'ไม่มา')).toHaveCount(0);
    await press(page, 'ยืนยันนัด');
    await press(page, 'ยืนยันนัดนี้');
    await said(page, 'ยืนยันนัด');
    await expect(row(page, GUEST_NAME)).toContainText('ยืนยันนัดแล้ว');
    await waitForMail(email, { subject: 'ยืนยันนัดดูห้องแล้ว' });

    await openRow(page, GUEST_NAME);
    await expect(button(page, 'ยืนยันนัด')).toHaveCount(0);
    await press(page, 'เลื่อนนัด');
    await expect(slotRadio(page, second!)).toBeDisabled();
    await expect(slotRadio(page, first!)).toHaveCount(0);
    await chooseSlot(page, third!);
    await press(page, 'เลื่อนนัด');
    await said(page, `${timeOf(third!)} น. แล้ว`);
    const moved = await waitForMail(email, { subject: 'เลื่อนนัดดูห้อง' });
    expect(moved.text).toContain(`${timeOf(third!)} น.`);

    await page.goto(`/admin/visits?date=${dayOf(third!)}&status=CONFIRMED`);
    await openRow(page, GUEST_NAME);
    await expect(dialog(page)).toContainText('เลื่อนมาจาก');
    await press(page, 'ยกเลิกนัด');
    await press(page, 'ยืนยันการยกเลิก');
    const reason = dialog(page).getByRole('textbox', { name: 'เหตุผล' });
    await expect(reason).toBeFocused();
    await reason.fill('ช่างเข้าซ่อมวันนั้น');
    await press(page, 'ยืนยันการยกเลิก');
    await said(page, 'ยกเลิกนัด');
    await expect(row(page, GUEST_NAME)).toHaveCount(0);
    const cancelled = await waitForMail(email, { subject: 'ยกเลิกนัดดูห้องแล้ว' });
    expect(cancelled.text).toContain('ช่างเข้าซ่อมวันนั้น');
  });
});

test('a guest who came gets a booking of a room they saw, on a phone (AC-56)', async ({
  page,
  browser,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const [free, taken, other] = await numbersOf(request, 3);
  await post(admin, '/api/admin/bookings', {
    roomNumber: taken,
    moveInDate: bangkokToday(),
    contactName: 'สมชาย ทดสอบ',
    contactPhone: '0898765432',
    contactEmail: guest(),
  });
  const email = guest();
  // Other specs leave viewings of the usual guest on that day.
  const name = 'สมปอง ทดสอบ';
  const id = await makeVisit({
    rooms: [free!, taken!],
    startsAt: daysAgo(1),
    email,
    status: 'CONFIRMED',
    name,
  });
  await openAs(page, account, `/admin/visits?date=${dayOf(daysAgo(1))}`);
  await openRow(page, name);
  await expect(button(page, 'จองให้เลย')).toHaveCount(0);
  await press(page, 'มาแล้ว');
  await press(page, 'บันทึกว่ามาแล้ว');
  await press(page, 'จองให้เลย');
  const rooms = dialog(page).getByRole('radio');
  await expect(rooms).toHaveCount(2);
  await expect(dialog(page).getByRole('radio', { name: `ห้อง ${taken}` })).toBeDisabled();
  await expect(dialog(page).getByRole('radio', { name: `ห้อง ${free}` })).toBeChecked();
  await expect(dialog(page)).not.toContainText(`ห้อง ${other}`);
  await dialog(page).getByLabel('วันที่จะเข้าพัก').fill(bangkokToday());
  await press(page, 'จองให้เลย');

  await expect(page).toHaveURL(/\/admin\/bookings\?id=[0-9a-f-]{36}$/);
  await expect(dialog(page).getByRole('heading', { name: `การจองห้อง ${free}` })).toBeVisible();
  for (const text of ['รออนุมัติ', 'จากนัดดูห้อง', email]) {
    await expect(dialog(page)).toContainText(text);
  }
  expect(await bookingsOf(email)).toEqual([{ status: 'PENDING', source: 'VISIT' }]);
  const booker = await (await browser.newContext()).newPage();
  await booker.goto('/rooms?view=plan');
  await expect(booker.locator(`main a[href="/rooms/${free}"] [data-status]`)).toHaveText('ติดจอง');
  // No code to type: the link in the email is enough.
  const mail = await waitForMail(email, { subject: 'ได้รับคำขอจอง' });
  await booker.goto(linkIn(mail, '/my/bookings'));
  await expect(heading(booker, `จองห้อง ${free}`)).toBeVisible();
  await booker.context().close();

  // Back to the viewing, which is not among those of today.
  await dialog(page).getByRole('link', { name: 'ดูนัดดูห้อง' }).click();
  await expect(page).toHaveURL(`/admin/visits?id=${id}`);
  await expect(dialog(page)).toContainText('มาดูห้องแล้ว');
  await expect(dialog(page).getByRole('link', { name: 'ดูการจอง' })).toBeVisible();
});

test('"did not come" counts in the history of the contact (AC-53)', async ({ page, request }) => {
  const email = guest();
  const rooms = await numbersOf(request, 1);
  const id = await makeVisit({ rooms, startsAt: daysAgo(2), email });
  await openAs(page, account, `/admin/visits?id=${id}`);
  const missed = dialog(page)
    .getByRole('row', { name: /^ไม่มาตามนัด/ })
    .getByRole('cell')
    .first();
  await expect(missed).toHaveText('0');
  await press(page, 'ไม่มา');
  await press(page, 'บันทึกว่าไม่มา');
  await expect(dialog(page)).toContainText('บันทึกว่าไม่มาแล้ว');
  await expect(missed).toHaveText('1');
  await expect(dialog(page)).toContainText('ไม่ได้มาตามนัด');
  await expect(button(page, 'มาแล้ว')).toHaveCount(0);
});

test('books for a blocked contact only after a question, and once when the answer is lost', async ({
  page,
  request,
}) => {
  const [room] = await numbersOf(request, 1);
  const email = guest();
  const id = await makeVisit({ rooms: [room!], startsAt: daysAgo(1), email });
  await post(admin, `/api/admin/visits/${id}/attended`);
  await post(admin, '/api/admin/blocklist', { kind: 'EMAIL', value: email, reason: 'ทดสอบ' });
  await openAs(page, account, `/admin/visits?id=${id}`);
  await press(page, 'จองให้เลย');
  await dialog(page).getByLabel('วันที่จะเข้าพัก').fill(bangkokToday());
  await press(page, 'จองให้เลย');
  await expect(dialog(page).getByRole('heading')).toHaveText('ผู้ติดต่อนี้ถูกบล็อกอยู่');
  expect(await bookingsOf(email)).toEqual([]);
  expect((await publicRoom(request, room!)).status).toBe('AVAILABLE');

  let sent = 0;
  await page.route('**/book', async (route) => {
    sent += 1;
    await route.fetch();
    await route.abort();
  });
  await press(page, 'ยืนยันจองให้');
  await expect(page).toHaveURL(/\/admin\/bookings\?id=[0-9a-f-]{36}$/);
  await expect(dialog(page)).toContainText(email);
  expect(sent).toBe(1);
  expect(await bookingsOf(email)).toHaveLength(1);
});

test('a slot that fills up while the dialog is open costs nothing but another choice', async ({
  page,
  request,
}) => {
  await withSchedule(admin, { capacityPerSlot: 1 }, async () => {
    const [first, second, third] = await freeSlots(request);
    const rooms = await numbersOf(request, 1);
    const id = await makeVisit({ rooms, startsAt: first!, email: guest() });
    await openAs(page, account, `/admin/visits?id=${id}`);
    await press(page, 'เลื่อนนัด');
    await chooseSlot(page, second!);
    await makeVisit({ rooms, startsAt: second!, email: guest() });
    await press(page, 'เลื่อนนัด');
    await expect(dialog(page).getByText('รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น')).toBeVisible();
    await expect(slotRadio(page, second!)).toBeDisabled();
    await chooseSlot(page, third!);
    await press(page, 'เลื่อนนัด');
    await said(page, 'เลื่อนนัดไป');
  });
});

test('two admins: the second sees what the first did, and changes nothing', async ({
  page,
  request,
}) => {
  const [first, second, third] = await freeSlots(request);
  const rooms = await numbersOf(request, 1);
  const id = await makeVisit({ rooms, startsAt: first!, email: guest(), status: 'CONFIRMED' });
  await openAs(page, account, `/admin/visits?id=${id}`);
  await press(page, 'เลื่อนนัด');
  await chooseSlot(page, third!);
  await post(admin, `/api/admin/visits/${id}/reschedule`, { slotStartsAt: second! });
  await press(page, 'เลื่อนนัด');
  await expect(dialog(page)).toContainText('เปลี่ยนไปแล้วระหว่างนี้');
  await expect(dialog(page).getByRole('heading', { name: /^นัดดูห้อง/ })).toContainText(
    timeOf(second!),
  );
  await press(page, 'ยกเลิกนัด');
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('ทดสอบ');
  await post(admin, `/api/admin/visits/${id}/cancel`, { reason: 'อีกคนทำก่อน' });
  await press(page, 'ยืนยันการยกเลิก');
  await expect(dialog(page)).toContainText('อีกคนทำก่อน');
  await expect(button(page, 'เลื่อนนัด')).toHaveCount(0);
});

test('shows the week of any day, and warns when the schedule does not fit any more', async ({
  page,
  request,
}) => {
  const slots = await freeSlots(request);
  const startsAt = slots.at(-1)!;
  const rooms = await numbersOf(request, 1);
  const name = 'สมปอง ทดสอบ';
  await makeVisit({ rooms, startsAt, email: guest(), name });
  await withSchedule(admin, { closures: [{ date: dayOf(startsAt), note: null }] }, async () => {
    await openAs(page, account, '/admin/visits');
    await page.getByRole('link', { name: 'รายสัปดาห์' }).click();
    await expect(page).toHaveURL('/admin/visits?view=week');
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(7);
    await page.getByLabel('ไปวันที่').fill(dayOf(startsAt));
    await page.getByRole('button', { name: 'ไป', exact: true }).click();
    await expect(page).toHaveURL(`/admin/visits?date=${dayOf(startsAt)}&view=week`);
    await expect(row(page, name)).toContainText('ตรงกับวันหยุด');
    await page.getByRole('link', { name: 'รอหอพักยืนยัน' }).click();
    await openRow(page, name);
    await expect(dialog(page)).toContainText('ตรงกับวันหยุด');
    await page.goBack();
    await expect(dialog(page)).toBeHidden();
  });
});

test('takes nothing from the address for granted, and keeps the contact out of it', async ({
  page,
  request,
}) => {
  const email = guest();
  const [startsAt] = await freeSlots(request);
  const id = await makeVisit({
    rooms: await numbersOf(request, 1),
    startsAt: startsAt!,
    email,
    name: '<img src=x onerror=alert(1)>',
    note: '<script>alert(1)</script>',
  });
  await openAs(page, account, '/admin/visits');
  for (const query of ['date=2026-02-31', 'date=9999-12-31&view=week', 'view=x&status=y&id=../a']) {
    expect((await page.goto(`/admin/visits?${query}`))?.status(), query).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'นัดดูห้อง' })).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
  }
  const urls: string[] = [];
  page.on('request', (sent) => urls.push(sent.url()));
  await page.goto(`/admin/visits?id=${id}`);
  await expect(dialog(page)).toContainText(email);
  await expect(dialog(page)).toContainText('<script>alert(1)</script>');
  await expect(dialog(page)).toContainText('<img src=x');
  await expect(dialog(page).locator('img')).toHaveCount(0);
  expect(decodeURIComponent(urls.join('\n'))).not.toContain(email);
  const kept = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(kept).not.toContain(email);
});
