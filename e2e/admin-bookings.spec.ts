import { type APIRequestContext, type Browser, expect, type Page } from '@playwright/test';

import {
  createAdmin,
  type Credentials,
  fillLogin,
  newEmail,
  openAs,
  post,
  signedInClient,
} from './support/accounts.ts';
import { bookFor, restoreDorm } from './support/admin-bookings.ts';
import { publicRoom } from './support/api.ts';
import {
  bangkokToday,
  book,
  codeFor,
  enterCode,
  fillBooking,
  forgetRequests,
  freeRooms,
  GUEST_NAME,
  heading,
  sendBooking,
} from './support/bookings.ts';
import { linkIn, waitForMail } from './support/mailpit.ts';
import { drawJpeg } from './support/pictures.ts';
import { test } from './support/test.ts';

/** The bookings, tenancies and blocked contacts of the back office (T31). */
const PREFIX = 'abk';
const guest = () => newEmail(PREFIX);
let account: Credentials;
let admin: APIRequestContext;

test.beforeAll(async () => {
  account = createAdmin('bookings');
  admin = await signedInClient(account);
});
test.beforeEach(forgetRequests);
test.afterEach(() => restoreDorm(admin, PREFIX));
test.afterAll(() => admin.dispose());

const dialog = (page: Page) => page.getByRole('dialog');
const press = (page: Page, name: string | RegExp) =>
  dialog(page).getByRole('button', { name, exact: true }).click();
const said = (page: Page, text: string) =>
  expect(page.getByRole('main').getByRole('status').filter({ hasText: text })).toBeVisible();
const openRow = (page: Page, room: string) =>
  page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^ห้อง ${room} `) })
    .first()
    .click();
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();
const roomStatus = async (page: Page, number: string) => {
  await page.goto('/rooms?view=plan');
  return page.locator(`main a[href="/rooms/${number}"] [data-status]`);
};
const freeRoom = async (request: APIRequestContext) => (await freeRooms(request, 1))[0]!.number;

test('approves one booking and rejects another; its room is free again (AC-13)', async ({
  page,
  browser,
  request,
}) => {
  const [first, second] = (await freeRooms(request, 2)).map(({ number }) => number);
  const emails = [guest(), guest()] as const;
  const guests = await newPage(browser);
  await book(guests, first!, emails[0]);
  // The slip of the first one, as a guest attaches it.
  await guests.goto('/my/bookings');
  await guests.getByLabel(/แนบสลิป/).setInputFiles(await drawJpeg(guests, 'slip.jpg', '#0a5fb4'));
  await guests.getByRole('button', { name: 'ส่งสลิป' }).click();
  await expect(guests.getByText(`ส่งสลิปของห้อง ${first} แล้ว`)).toBeVisible();
  await guests.context().clearCookies();
  await book(guests, second!, emails[1]);

  await openAs(page, account, '/admin/bookings?status=PENDING');
  await openRow(page, first!);
  await expect(page).toHaveURL(/\?status=PENDING&id=[0-9a-f-]{36}$/);
  await expect(dialog(page)).toContainText(GUEST_NAME);
  await expect(dialog(page)).toContainText(emails[0]);
  await expect(dialog(page)).toContainText('เว็บ');
  const slip = dialog(page).getByRole('img', { name: /สลิป/ });
  await expect
    .poll(() => slip.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(dialog(page).getByRole('button', { name: 'ยกเลิกการจอง' })).toHaveCount(0);
  await press(page, 'อนุมัติ');
  await press(page, 'ยืนยันอนุมัติ');
  await said(page, `อนุมัติการจองห้อง ${first} แล้ว`);
  await expect(page).toHaveURL('/admin/bookings?status=PENDING');
  await waitForMail(emails[0], { subject: 'ได้รับอนุมัติแล้ว' });

  await openRow(page, second!);
  await expect(dialog(page)).toContainText('ยังไม่แนบสลิป');
  await press(page, 'ปฏิเสธ');
  await press(page, 'ปฏิเสธการจอง');
  await expect(dialog(page).getByRole('textbox', { name: 'เหตุผล' })).toBeFocused();
  const reason = 'ห้องนี้ต้องปิดซ่อมก่อน';
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill(reason);
  await press(page, 'ปฏิเสธการจอง');
  await said(page, `ปฏิเสธการจองห้อง ${second} แล้ว`);
  expect((await waitForMail(emails[1], { subject: 'ไม่ได้รับอนุมัติ' })).text).toContain(reason);
  await expect(await roomStatus(guests, second!)).toHaveText('ว่าง');
  await expect(await roomStatus(guests, first!)).toHaveText('ติดจอง');
  await guests.context().close();

  // An approved one is cancelled, not rejected.
  await page.getByRole('link', { name: 'อนุมัติแล้ว', exact: true }).click();
  await expect(page).toHaveURL('/admin/bookings?status=APPROVED');
  await openRow(page, first!);
  await expect(dialog(page).getByRole('button', { name: 'ปฏิเสธ', exact: true })).toHaveCount(0);
  await press(page, 'ยกเลิกการจอง');
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('ผู้จองขอเปลี่ยนวัน');
  await press(page, 'ยืนยันการยกเลิก');
  await said(page, `ยกเลิกการจองห้อง ${first} แล้ว`);
  expect((await publicRoom(request, first!)).status).toBe('AVAILABLE');
});

test('two admins: the second learns that the booking is done, and nothing happens twice', async ({
  page,
  request,
}) => {
  const room = await freeRoom(request);
  const { id } = await bookFor(admin, room, guest());
  await openAs(page, account, `/admin/bookings?id=${id}`);
  await press(page, 'อนุมัติ');
  await post(admin, `/api/admin/bookings/${id}/reject`, { reason: 'อีกคนทำก่อน' });
  await press(page, 'ยืนยันอนุมัติ');
  await expect(dialog(page)).toContainText('อีกคนทำก่อน');
  await expect(dialog(page).getByRole('status').first()).toContainText('ปฏิเสธ');
  await expect(dialog(page).getByRole('button', { name: 'อนุมัติ', exact: true })).toHaveCount(0);
  expect((await publicRoom(request, room)).status).toBe('AVAILABLE');
});

test('an answer that is lost on the way does not check in twice', async ({ page, request }) => {
  const room = await freeRoom(request);
  const email = guest();
  const { id } = await bookFor(admin, room, email);
  await post(admin, `/api/admin/bookings/${id}/approve`);
  await openAs(page, account, `/admin/bookings?id=${id}`);
  await press(page, 'เช็กอิน');
  await dialog(page).getByLabel('เลขมิเตอร์น้ำเริ่มต้น').fill('10');
  await dialog(page).getByLabel('เลขมิเตอร์ไฟเริ่มต้น').fill('100');
  let sent = 0;
  await page.route('**/check-in', async (route) => {
    sent += 1;
    await route.fetch();
    await route.abort();
  });
  await press(page, 'เช็กอิน');
  await expect(dialog(page).getByRole('heading', { name: /กรุณาตรวจอีเมล/ })).toBeVisible();
  await expect(dialog(page)).toContainText(email);
  expect(sent).toBe(1);
  await press(page, 'ตรวจแล้ว');
  await expect(dialog(page).getByRole('link', { name: 'ดูสัญญาเช่า' })).toBeVisible();
});

test('books for a customer, who gets the link to manage it (AC-49), then moves in (AC-15) and out (AC-16)', async ({
  page,
  browser,
  request,
}) => {
  const room = await freeRoom(request);
  const email = guest();
  await openAs(page, account, '/admin/bookings');
  await page.getByRole('button', { name: 'สร้างการจองแทน' }).click();
  const form = dialog(page);
  await form.getByLabel('ห้อง', { exact: true }).selectOption(room);
  await form.getByLabel('ชื่อ-นามสกุล').fill(GUEST_NAME);
  await form.getByLabel('เบอร์โทรศัพท์').fill('081-234-5678');
  await form.getByLabel('วันที่จะเข้าพัก').fill(bangkokToday());
  await press(page, 'สร้างการจอง');
  await expect(form.getByRole('textbox', { name: 'อีเมล' })).toHaveAccessibleDescription(
    /กรุณากรอกอีเมล/,
  );
  await form.getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await press(page, 'สร้างการจอง');
  await said(page, `สร้างการจองห้อง ${room} แล้ว`);

  const booker = await newPage(browser);
  await booker.goto(linkIn(await waitForMail(email, { subject: 'ได้รับคำขอจอง' }), '/my/bookings'));
  await expect(heading(booker, `จองห้อง ${room}`)).toBeVisible();
  await booker.context().close();

  await openRow(page, room);
  await expect(dialog(page)).toContainText('แอดมินสร้างแทน');
  await press(page, 'อนุมัติ');
  await press(page, 'ยืนยันอนุมัติ');
  await said(page, `อนุมัติการจองห้อง ${room} แล้ว`);

  await openRow(page, room);
  await press(page, 'เช็กอิน');
  await expect(dialog(page)).toContainText(`ระบบจะส่งลิงก์ตั้งรหัสผ่านไปที่ ${email}`);
  await dialog(page).getByLabel('เลขมิเตอร์น้ำเริ่มต้น').fill('1,234');
  await dialog(page).getByLabel('เลขมิเตอร์ไฟเริ่มต้น').fill('5678');
  await press(page, 'เช็กอิน');
  await said(page, `เช็กอินห้อง ${room} แล้ว`);

  const resident = await newPage(browser);
  await expect(await roomStatus(resident, room)).toHaveText('ไม่ว่าง');
  const link = linkIn(await waitForMail(email, { subject: 'ตั้งรหัสผ่าน' }), '/set-password');
  const password = 'e2e resident password';
  await resident.goto(link);
  await resident.getByLabel('รหัสผ่านใหม่', { exact: true }).fill(password);
  await resident.getByLabel(/ยืนยันรหัสผ่าน|อีกครั้ง/).fill(password);
  await resident.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
  await expect(resident.getByRole('button', { name: 'บันทึกรหัสผ่าน' })).toHaveCount(0);
  await openAs(resident, { email, password }, '/resident');
  expect((await resident.goto('/resident'))?.status()).toBe(200);

  await page.goto('/admin/residents');
  await openRow(page, room);
  await expect(dialog(page)).toContainText('1,234');
  await press(page, 'เช็กเอาต์');
  await press(page, 'เช็กเอาต์');
  await expect(dialog(page).getByRole('radiogroup')).toBeFocused();
  await dialog(page).getByRole('radio', { name: 'ปิดปรับปรุง' }).check();
  await press(page, 'เช็กเอาต์');
  await said(page, `เช็กเอาต์ห้อง ${room} แล้ว ห้องเป็น “ปิดปรับปรุง”`);
  await page.getByRole('link', { name: 'ย้ายออกแล้ว' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: email })).toBeVisible();

  await expect(await roomStatus(resident, room)).toHaveText('ปิดปรับปรุง');
  await resident.context().clearCookies();
  await resident.goto('/login');
  await fillLogin(resident, { email, password });
  await expect(resident).not.toHaveURL(/\/login/);
  expect((await resident.goto('/resident'))?.status()).toBe(403);
  await resident.context().close();
});

test('warns when the email of a new resident already has an account', async ({ page, request }) => {
  const room = await freeRoom(request);
  const email = guest();
  const ready = async () => {
    const { id } = await bookFor(admin, room, email);
    await post(admin, `/api/admin/bookings/${id}/approve`);
    return id;
  };
  const readings = {
    startDate: bangkokToday(),
    startWaterReading: 1,
    startElectricReading: 1,
  };
  const before = await post<{ tenancyId: string }>(
    admin,
    `/api/admin/bookings/${await ready()}/check-in`,
    readings,
  );
  await post(admin, `/api/admin/tenancies/${before.tenancyId}/check-out`, {
    endDate: bangkokToday(),
    roomStatus: 'AVAILABLE',
  });

  await openAs(page, account, `/admin/bookings?id=${await ready()}`);
  await press(page, 'เช็กอิน');
  await dialog(page).getByLabel('เลขมิเตอร์น้ำเริ่มต้น').fill('10');
  await dialog(page).getByLabel('เลขมิเตอร์ไฟเริ่มต้น').fill('100');
  await press(page, 'เช็กอิน');
  await expect(dialog(page).getByRole('alert')).toContainText('มีบัญชีอยู่ก่อนแล้ว');
  await expect(dialog(page).getByRole('alert')).toContainText(email);
});

test('a blocked email cannot book until it is unblocked; the dorm still can for it (AC-53)', async ({
  page,
  browser,
  request,
}) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  const [first, second] = (await freeRooms(request, 2)).map(({ number }) => number);
  const email = guest();
  const booker = await newPage(browser);
  await book(booker, first!, email);

  await openAs(page, account, '/admin/bookings?status=PENDING');
  await openRow(page, first!);
  await press(page, 'บล็อกอีเมลนี้');
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('จองแล้วไม่มา');
  await press(page, 'บล็อก');
  await expect(dialog(page).getByText('ถูกบล็อก', { exact: true })).toBeVisible();
  await press(page, 'ปฏิเสธ');
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('ติดต่อไม่ได้');
  await press(page, 'ปฏิเสธการจอง');
  await said(page, `ปฏิเสธการจองห้อง ${first} แล้ว`);

  await fillBooking(booker, second!, email);
  await sendBooking(booker);
  await enterCode(booker, await codeFor(email, 2));
  await expect(heading(booker, 'กรุณาติดต่อหอพัก')).toBeVisible();
  await expect(booker.getByRole('main')).not.toContainText('บล็อก');
  expect((await publicRoom(request, second!)).status).toBe('AVAILABLE');

  // The dorm can, after a second question.
  await page.getByRole('button', { name: 'สร้างการจองแทน' }).click();
  await dialog(page).getByLabel('ห้อง', { exact: true }).selectOption(second!);
  await dialog(page).getByLabel('ชื่อ-นามสกุล').fill(GUEST_NAME);
  await dialog(page).getByLabel('เบอร์โทรศัพท์').fill('0812345678');
  await dialog(page).getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await dialog(page).getByLabel('วันที่จะเข้าพัก').fill(bangkokToday());
  await press(page, 'สร้างการจอง');
  await expect(dialog(page).getByRole('heading')).toHaveText('ผู้ติดต่อนี้ถูกบล็อกอยู่');
  expect((await publicRoom(request, second!)).status).toBe('AVAILABLE');
  await press(page, 'กลับไปแก้ไข');
  await expect(dialog(page).getByRole('textbox', { name: 'อีเมล' })).toHaveValue(email);
  await press(page, 'สร้างการจอง');
  await press(page, 'ยืนยันจองให้');
  await said(page, `สร้างการจองห้อง ${second} แล้ว`);
  await openRow(page, second!);
  await press(page, 'ปฏิเสธ');
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('ลูกค้าเปลี่ยนใจ');
  await press(page, 'ปฏิเสธการจอง');
  await said(page, `ปฏิเสธการจองห้อง ${second} แล้ว`);

  await page.goto('/admin/blocklist');
  await expect(page.getByRole('listitem', { name: email })).toContainText('จองแล้วไม่มา');
  await page.getByRole('button', { name: `ปลดบล็อก อีเมล ${email}` }).click();
  await dialog(page).getByRole('textbox', { name: 'เหตุผล' }).fill('คุยกันแล้ว');
  await press(page, 'ปลดบล็อก');
  await said(page, `ปลดบล็อกอีเมล ${email} แล้ว`);
  await expect(page.getByRole('listitem', { name: email })).toHaveCount(0);
  await page.getByRole('link', { name: 'ปลดบล็อกแล้ว' }).click();
  await expect(page.getByRole('listitem', { name: email })).toContainText('คุยกันแล้ว');

  await fillBooking(booker, second!, email);
  await sendBooking(booker);
  await enterCode(booker, await codeFor(email, 3));
  await expect(heading(booker, `ส่งคำขอจองห้อง ${second} แล้ว`)).toBeVisible();
  await booker.context().close();
});

test('nothing of a contact is in an address or kept in the browser', async ({ page, request }) => {
  const email = guest();
  const { id } = await bookFor(admin, await freeRoom(request), email);
  const urls: string[] = [];
  page.on('request', (sent) => urls.push(sent.url()));
  await openAs(page, account, `/admin/bookings?id=${id}`);
  await expect(dialog(page)).toContainText(email);
  expect(decodeURIComponent(urls.join('\n'))).not.toContain(email);
  const kept = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(kept).not.toContain(email);
});

test('asks before Escape or Back throws away what was typed, and only then', async ({ page }) => {
  await openAs(page, account, '/admin');
  await page.getByRole('link', { name: 'การจอง', exact: true }).first().click();
  await expect(page).toHaveURL('/admin/bookings');
  const question = dialog(page).getByRole('group', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
  const name = dialog(page).getByLabel('ชื่อ-นามสกุล');
  const openForm = () => page.getByRole('button', { name: 'สร้างการจองแทน' }).click();

  await openForm();
  await expect(name).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  await openForm();
  await name.fill(GUEST_NAME);
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await press(page, 'ทำต่อ');
  await page.goBack();
  await expect(question).toBeVisible();
  await expect(page).toHaveURL('/admin/bookings');
  await expect(name).toHaveValue(GUEST_NAME);
  await press(page, 'ออกจากหน้านี้');
  await expect(page).toHaveURL('/admin');
  await expect(dialog(page)).toHaveCount(0);
});
