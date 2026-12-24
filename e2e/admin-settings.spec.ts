import { type APIRequestContext, expect, type Page } from '@playwright/test';

import type { Settings } from '../packages/shared/src/schemas/settings.ts';
import type { AdminVisitSchedule } from '../packages/shared/src/schemas/visits.ts';
import {
  checkIn,
  checkOut,
  createAdmin,
  type Credentials,
  fillLogin,
  newEmail,
  openAs,
  signedInClient,
} from './support/accounts.ts';
import {
  book,
  cancelGuestBookings,
  changeSettings,
  fillBooking,
  forgetRequests,
  freeRooms,
  sendBooking,
} from './support/bookings.ts';
import { waitForMail } from './support/mailpit.ts';
import { drawJpeg } from './support/pictures.ts';
import { test } from './support/test.ts';
import {
  cancelGuestVisits,
  makeVisit,
  slotRadio,
  visitSlots,
  withSchedule,
} from './support/visits.ts';

let account: Credentials;
let admin: APIRequestContext;
let before: Settings;
const CATALOGS = ['nearby-places', 'move-in-fees', 'room-tags', 'amenities'] as const;
/** Of the answer, but changed on their own or not at all. */
const NOT_SENT = ['paymentQrUrl', 'logo', 'heroImages', 'mail'];
let catalogIds: Set<string>;

async function read<T>(path: string): Promise<T> {
  const response = await admin.get(path);
  expect(response.ok(), path).toBe(true);
  return ((await response.json()) as { data: T }).data;
}
const itemsOf = (catalog: string) => read<{ id: string }[]>(`/api/admin/${catalog}`);

test.beforeAll(async () => {
  account = createAdmin('settings');
  admin = await signedInClient(account);
  before = await read<Settings>('/api/admin/settings');
  catalogIds = new Set((await Promise.all(CATALOGS.map(itemsOf))).flat().map(({ id }) => id));
});
test.beforeEach(forgetRequests);
/** Whatever happened, the next test finds the dorm of the seed. */
test.afterEach(async () => {
  const fields = Object.entries(before).filter(([name]) => !NOT_SENT.includes(name));
  await changeSettings(admin, Object.fromEntries(fields));
  const now = await read<Settings>('/api/admin/settings');
  if (before.paymentQrUrl === null && now.paymentQrUrl !== null) {
    await admin.delete('/api/admin/settings/payment-qr');
  }
  for (const catalog of CATALOGS) {
    for (const { id } of await itemsOf(catalog)) {
      if (!catalogIds.has(id)) await admin.delete(`/api/admin/${catalog}/${id}`);
    }
  }
  await cancelGuestVisits(admin);
  await cancelGuestBookings(admin);
});
test.afterAll(() => admin.dispose());

const main = (page: Page) => page.getByRole('main');
const dialog = (page: Page) => page.getByRole('dialog');
const field = (page: Page, name: RegExp) => main(page).getByRole('textbox', { name });
const press = (page: Page, name: string) =>
  main(page).getByRole('button', { name, exact: true }).click();
const pressIn = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name, exact: true }).click();
const tab = (page: Page, name: string | RegExp) =>
  main(page).getByRole('navigation', { name: 'หมวดการตั้งค่า' }).getByRole('link', { name });
const said = (page: Page, text: string | RegExp) =>
  expect(main(page).getByRole('status').filter({ hasText: text })).toBeVisible();
const openTab = (page: Page, id: string) => openAs(page, account, `/admin/settings?tab=${id}`);

test('AC-31: a new name and a nearby place show on the public site at once', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  await openTab(page, 'dorm');
  await field(page, /^ชื่อหอพัก/).fill('หอพักทดสอบชื่อใหม่');
  await press(page, 'บันทึกข้อมูลหอพัก');
  await said(page, 'บันทึกข้อมูลหอพักแล้ว');

  await tab(page, 'สถานที่ใกล้เคียง').click();
  await press(page, 'เพิ่มสถานที่');
  await dialog(page)
    .getByRole('textbox', { name: /^ชื่อสถานที่/ })
    .fill('ตลาดทดสอบ');
  await dialog(page)
    .getByRole('textbox', { name: /^ระยะทาง/ })
    .fill('1200');
  await pressIn(page, 'บันทึก');
  await said(page, /ตลาดทดสอบ แล้ว/);

  await page.goto('/');
  await expect(page).toHaveTitle(/หอพักทดสอบชื่อใหม่/);
  const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect((JSON.parse(ld ?? '{}') as { name?: string }).name).toBe('หอพักทดสอบชื่อใหม่');
  await page.goto(`/rooms/${room!.number}`);
  const place = main(page).getByRole('listitem').filter({ hasText: 'ตลาดทดสอบ' });
  await expect(place).toContainText('1.2 กม.');
});

test('nothing typed is lost: tabs, links, Back, and another admin (AC-31)', async ({ page }) => {
  await openAs(page, account, '/admin');
  await page.getByRole('link', { name: 'ตั้งค่า' }).first().click();
  await expect(page).toHaveURL('/admin/settings');
  await field(page, /^คำโปรย/).fill('คำโปรยของฉัน');
  await tab(page, 'บิล').click();
  await expect(page).toHaveURL('/admin/settings?tab=bills');
  await expect(tab(page, /^ข้อมูลหอ/)).toHaveAccessibleName(/ยังไม่ได้บันทึก/);

  // A link of the menu.
  const question = page.getByRole('dialog', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
  await page.getByRole('link', { name: 'ผู้อาศัย' }).first().click();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'อยู่หน้านี้ต่อ' }).click();

  // Back within the page is free; Back out of it asks.
  await page.goBack();
  await expect(page).toHaveURL('/admin/settings');
  await expect(field(page, /^คำโปรย/)).toHaveValue('คำโปรยของฉัน');
  await expect(question).toBeHidden();
  await page.goBack();
  await expect(question).toBeVisible();
  await expect(page).toHaveURL('/admin/settings');
  await question.getByRole('button', { name: 'อยู่หน้านี้ต่อ' }).click();
  await expect(field(page, /^คำโปรย/)).toHaveValue('คำโปรยของฉัน');

  // Another admin saves another field, then the same one.
  await changeSettings(admin, { contactEmail: 'other@example.test', tagline: 'คำโปรยของอีกคน' });
  await press(page, 'บันทึกข้อมูลหอพัก');
  await expect(main(page).getByRole('alert')).toContainText('คำโปรย: คำโปรยของอีกคน');
  expect((await read<Settings>('/api/admin/settings')).tagline).toBe('คำโปรยของอีกคน');
  await press(page, 'บันทึกของฉันแทน');
  await said(page, 'บันทึกข้อมูลหอพักแล้ว');
  expect(await read<Settings>('/api/admin/settings')).toMatchObject({
    tagline: 'คำโปรยของฉัน',
    contactEmail: 'other@example.test',
  });

  // Told to leave, it leaves.
  await field(page, /^คำโปรย/).fill('ทิ้งได้');
  await page.goBack();
  await question.getByRole('button', { name: 'ออกโดยไม่บันทึก' }).click();
  await expect(page).toHaveURL('/admin');
});

test('AC-33: a reset password is shown once, works, and has to be changed', async ({
  page,
  browser,
}) => {
  const resident = await checkIn(admin, 'reset');
  try {
    await openAs(page, account, '/admin/users');
    await main(page).getByRole('searchbox').fill(resident.email);
    await press(page, 'ค้นหา');
    await expect(page).toHaveURL(/\/admin\/users\?q=/);
    await expect(main(page).getByRole('list', { name: 'ผู้ใช้' }).getByRole('listitem')).toHaveCount(
      1,
    );
    await press(page, resident.fullName);
    await pressIn(page, 'รีเซ็ตรหัสผ่าน');
    await pressIn(page, 'รีเซ็ตรหัสผ่าน');
    const shown = dialog(page).locator('[translate="no"]');
    const password = (await shown.textContent())!.trim();
    expect(password.length).toBeGreaterThanOrEqual(12);

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toContainText('จะไม่เห็นรหัสผ่านนี้อีก');
    await pressIn(page, 'ทำต่อ');
    expect(page.url()).not.toContain(password);
    expect(await page.title()).not.toContain(password);
    expect(
      await page.evaluate(() =>
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.history.state]),
      ),
    ).not.toContain(password);
    await pressIn(page, 'ส่งให้แล้ว ปิดหน้าต่าง');
    await expect(dialog(page)).toBeHidden();
    expect(await page.content()).not.toContain(password);
    await expect(main(page).getByText('รอตั้งรหัสผ่านใหม่')).toBeVisible();

    const theirs = await (await browser.newContext()).newPage();
    await theirs.goto('/login');
    await fillLogin(theirs, { email: resident.email, password });
    await expect(theirs).toHaveURL(/\/change-password/);
    await theirs.goto('/my/account');
    await expect(theirs).toHaveURL(/\/change-password/);
    await theirs.context().close();
  } finally {
    await checkOut(admin, resident);
  }
});

test('an admin makes another admin, closes the account and opens it again (AC-33)', async ({
  page,
}) => {
  const other = { email: newEmail('second-admin'), password: 'e2e made-up password' };
  await openAs(page, account, '/admin/users?role=ADMIN');
  await press(page, 'เพิ่มผู้ดูแล');
  await dialog(page).getByRole('textbox', { name: /^ชื่อ/ }).fill('ผู้ดูแล สำรอง');
  await dialog(page).getByRole('textbox', { name: 'อีเมล' }).fill(other.email);
  await dialog(page).getByLabel('รหัสผ่านใหม่', { exact: true }).fill(other.password);
  await dialog(page).getByLabel('รหัสผ่านใหม่อีกครั้ง').fill(other.password);
  await pressIn(page, 'สร้างบัญชีผู้ดูแล');
  await said(page, /^สร้างบัญชีผู้ดูแล/);
  await (await signedInClient(other)).dispose();

  await page.goto(`/admin/users?q=${encodeURIComponent(other.email)}`);
  await press(page, 'ผู้ดูแล สำรอง');
  await pressIn(page, 'ปิดบัญชี');
  await pressIn(page, 'ปิดบัญชี');
  await expect(main(page).getByText('ปิดบัญชีแล้ว', { exact: true })).toBeVisible();
  await expect(signedInClient(other)).rejects.toThrow();
  await press(page, 'ผู้ดูแล สำรอง');
  await pressIn(page, 'เปิดบัญชีอีกครั้ง');
  await pressIn(page, 'เปิดบัญชี');
  await said(page, /^เปิดบัญชีของ/);
  await (await signedInClient(other)).dispose();

  // Closed for good: the specs that count admins or accounts find none more in use.
  await press(page, 'ผู้ดูแล สำรอง');
  await pressIn(page, 'ปิดบัญชี');
  await pressIn(page, 'ปิดบัญชี');
  await said(page, /^ปิดบัญชีของ/);
});

test('AC-42: a move-in fee changes the total of the room page', async ({ page, request }) => {
  const [room] = await freeRooms(request, 1);
  const total = async () => {
    await page.goto(`/rooms/${room!.number}`);
    const text = await main(page)
      .getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' })
      .getByRole('row', { name: /^รวม/ })
      .getByRole('cell')
      .textContent();
    return Number((text ?? '').replace(/[^\d]/g, ''));
  };
  const without = await total();
  expect(without).toBeGreaterThan(0);
  await openTab(page, 'fees');
  await press(page, 'เพิ่มค่าแรกเข้า');
  await dialog(page)
    .getByRole('textbox', { name: /^ชื่อรายการ/ })
    .fill('ค่าทดสอบแรกเข้า');
  await dialog(page)
    .getByRole('textbox', { name: /^จำนวนเงิน/ })
    .fill('1,250');
  await pressIn(page, 'บันทึก');
  await said(page, /ค่าทดสอบแรกเข้า แล้ว/);
  expect(await total()).toBe(without + 1250);
  await expect(main(page).getByText('ค่าทดสอบแรกเข้า').first()).toBeVisible();
});

test('a tag and an amenity made here can be chosen for a room type and a room', async ({
  page,
}) => {
  await openTab(page, 'tags');
  await press(page, 'เพิ่มจุดเด่น');
  await dialog(page)
    .getByRole('textbox', { name: /^ข้อความ/ })
    .fill('ทดสอบจุดเด่น');
  await pressIn(page, 'บันทึก');
  await said(page, /ทดสอบจุดเด่น แล้ว/);
  await tab(page, 'สิ่งอำนวยความสะดวก').click();
  await press(page, 'เพิ่มสิ่งอำนวยความสะดวก');
  await dialog(page).getByRole('textbox', { name: /^ชื่อ/ }).fill('ทดสอบเครื่องซักผ้า');
  await dialog(page).getByRole('radio', { name: 'เครื่องซักผ้า' }).check();
  await pressIn(page, 'บันทึก');
  await said(page, /ทดสอบเครื่องซักผ้า แล้ว/);

  await page.goto('/admin/rooms/types');
  await main(page)
    .getByRole('button', { name: /^เพิ่มประเภทห้อง/ })
    .click();
  await expect(dialog(page).getByRole('checkbox', { name: 'ทดสอบเครื่องซักผ้า' })).toBeVisible();
  expect((await itemsOf('room-tags')).map((item) => (item as { label?: string }).label)).toContain(
    'ทดสอบจุดเด่น',
  );
});

test('AC-44: a new account, PromptPay and QR show to somebody who has booked', async ({
  page,
  browser,
  request,
}) => {
  test.slow();
  const [room] = await freeRooms(request, 1);
  const guest = await (await browser.newContext()).newPage();
  await book(guest, room!.number, newEmail('payer'));

  await openTab(page, 'payment');
  await field(page, /^ธนาคาร/).fill('ธนาคารทดสอบ');
  await field(page, /^ชื่อบัญชี/).fill('หอพักทดสอบ');
  await field(page, /^เลขบัญชี/).fill('000-1-23456-7');
  await field(page, /^พร้อมเพย์/).fill('0800000000');
  await press(page, 'บันทึกบัญชีรับโอน');
  await expect(dialog(page)).toContainText('000-1-23456-7');
  await expect(dialog(page)).toContainText('080-000-0000');
  await pressIn(page, 'ถูกต้อง บันทึก');
  await said(page, 'บันทึกบัญชีรับโอนแล้ว');
  await main(page)
    .getByLabel(/^(เลือก|เปลี่ยน)รูป QR/)
    .setInputFiles(await drawJpeg(page, 'qr.jpg', '#17253d'));
  await press(page, 'ใช้รูปนี้');
  await said(page, 'บันทึกรูป QR แล้ว');
  const preview = main(page).getByRole('region', { name: 'ที่ลูกค้าเห็นตอนนี้' });
  await expect(preview).toContainText('000-1-23456-7');

  await guest.goto('/my/bookings');
  await expect(main(guest)).toContainText('000-1-23456-7');
  await expect(main(guest)).toContainText('0800000000');
  await expect(main(guest)).toContainText('หอพักทดสอบ');
  const qr = main(guest).getByRole('img', { name: /^QR/ });
  await qr.scrollIntoViewIfNeeded();
  await expect
    .poll(() => qr.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await guest.context().close();

  // Nobody else sees it: neither the number nor the picture.
  const site = await request.get('/api/public/site');
  expect(await site.text()).not.toContain('000-1-23456-7');
  const { paymentQrUrl } = await read<Settings>('/api/admin/settings');
  expect((await request.get(paymentQrUrl!)).ok()).toBe(false);
});

test('AC-52: with the switch on, the booking form wants a slip and says nothing of "จองฟรี"', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  await openTab(page, 'booking');
  await main(page).getByRole('checkbox', { name: 'บังคับแนบสลิปมัดจำ' }).check();
  await press(page, 'บันทึกการจอง');
  await said(page, 'บันทึกการจองแล้ว');
  await fillBooking(page, room!.number, newEmail('slip'));
  await expect(page.getByText(/จองฟรี/)).toHaveCount(0);
  await page.getByRole('button', { name: 'ส่งคำขอจอง' }).click({ timeout: 20_000 });
  await expect(page.getByLabel(/แนบสลิป/)).toHaveAttribute('aria-invalid', 'true');
});

test('AC-51: with one request a day, the second of the same email is refused in Thai', async ({
  page,
  request,
}) => {
  const [first, second] = await freeRooms(request, 2);
  await openTab(page, 'booking');
  const perDay = field(page, /^คำขอจองต่อวัน/);
  await perDay.fill('21');
  await press(page, 'บันทึกการกันจองเล่น');
  await expect(perDay).toHaveAccessibleDescription(/1–20 ครั้ง/);
  await perDay.fill('1');
  await press(page, 'บันทึกการกันจองเล่น');
  await said(page, 'บันทึกการกันจองเล่นแล้ว');

  const email = newEmail('twice');
  await fillBooking(page, first!.number, email);
  await sendBooking(page);
  await fillBooking(page, second!.number, email);
  const answer = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.status() === 429,
  );
  await page.getByRole('button', { name: 'ส่งคำขอจอง' }).click({ timeout: 20_000 });
  await answer;
  await expect(main(page).getByRole('alert').filter({ hasText: /[ก-๙]/ }).first()).toBeVisible();
});

test('AC-54: the preview shows the very slots of /visit, and a day off has none', async ({
  page,
  request,
}) => {
  test.slow();
  const schedule = await read<AdminVisitSchedule>('/api/admin/settings/visit-schedule');
  // Puts the schedule back afterwards; changes nothing itself.
  await withSchedule(admin, { visitsEnabled: schedule.visitsEnabled }, async () => {
    const day = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('sv-SE', {
      timeZone: 'Asia/Bangkok',
    });
    const weekday = new Date(`${day}T12:00:00+07:00`).toLocaleDateString('th-TH', {
      weekday: 'long',
      timeZone: 'Asia/Bangkok',
    });
    const name = weekday.replace(/^วัน/, '');
    await openTab(page, 'visits');
    const hours = main(page).getByRole('group', { name, exact: true });
    // count() below does not wait for the page.
    await expect(hours).toBeVisible();
    while ((await hours.getByRole('button', { name: /^ลบ/ }).count()) > 0) {
      await hours.getByRole('button', { name: /^ลบ/ }).first().click();
    }
    for (const [index, from, to] of [
      [1, '09:15', '10:15'],
      [2, '16:00', '17:10'],
    ] as const) {
      await hours.getByRole('button', { name: 'เพิ่มช่วงเวลา' }).click();
      await hours.getByLabel(`${name} ช่วงที่ ${index} เริ่ม`).fill(from);
      await hours.getByLabel(`${name} ช่วงที่ ${index} ถึง`).fill(to);
    }
    await field(page, /^ความยาวแต่ละรอบ/).fill('30');
    await main(page).getByRole('checkbox', { name: 'เปิดรับนัดดูห้อง' }).check();
    const line = main(page)
      .getByRole('region', { name: 'ตัวอย่าง 7 วันข้างหน้า' })
      .getByRole('listitem')
      .nth(2);
    await expect(line).toContainText('09:15 09:45 16:00 16:30');
    await press(page, 'บันทึกตารางรับนัด');
    await said(page, /^บันทึกตารางรับนัดแล้ว/);

    const ofDay = async () =>
      (await visitSlots(request)).filter(
        ({ startsAt }) =>
          new Date(startsAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }) === day,
      );
    const slots = await ofDay();
    expect(
      slots.map(({ startsAt }) =>
        new Date(startsAt).toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Bangkok',
          hour: '2-digit',
          minute: '2-digit',
        }),
      ),
    ).toEqual(['09:15', '09:45', '16:00', '16:30']);
    const [room] = await freeRooms(request, 1);
    await page.goto(`/visit?room=${room!.number}`);
    await page.locator(`input[name="visitDay"][value="${day}"]`).check();
    for (const { startsAt } of slots) await expect(slotRadio(page, startsAt)).toBeVisible();

    // A day off, with a viewing on it already.
    const visit = await makeVisit({
      rooms: [room!.number],
      startsAt: slots[0]!.startsAt,
      email: newEmail('day-off'),
      status: 'CONFIRMED',
    });
    await page.goto('/admin/settings?tab=visits');
    await press(page, 'เพิ่มวันหยุด');
    await main(page).getByLabel('วันหยุดที่ 1', { exact: true }).fill(day);
    await expect(line).toContainText('วันหยุด');
    await press(page, 'บันทึกตารางรับนัด');
    await said(page, /มี 1 นัดที่ไม่ตรงกับตาราง/);
    expect(await ofDay()).toEqual([]);
    await page.goto(`/visit?room=${room!.number}`);
    await expect(page.locator(`input[name="visitDay"][value="${day}"]`)).toHaveCount(0);

    await page.goto('/admin/settings?tab=visits');
    await main(page).locator(`a[href="/admin/visits?id=${visit}"]`).click();
    await expect(dialog(page)).toContainText('ตรงกับวันหยุดของหอพัก');
  });
});

test('R11, R14: a test email arrives, and the page says at once that it was sent', async ({
  page,
}) => {
  const email = newEmail('notify');
  await openTab(page, 'notifications');
  await field(page, /^อีเมลรับแจ้งเตือน/).fill(email);
  await expect(main(page).getByRole('button', { name: 'ทดสอบส่งอีเมล' })).toBeDisabled();
  await press(page, 'บันทึกการแจ้งเตือน');
  await said(page, 'บันทึกการแจ้งเตือนแล้ว');
  await press(page, 'ทดสอบส่งอีเมล');
  await expect(main(page).getByText(`ส่งสำเร็จ ไปที่ ${email}`)).toBeVisible();
  await waitForMail(email, { subject: /./ });
});
