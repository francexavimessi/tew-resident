import { type APIRequestContext, type Browser, expect, type Page } from '@playwright/test';

import { createAdmin, newEmail, post, signedInClient } from './support/accounts.ts';
import { publicRoom } from './support/api.ts';
import {
  book,
  cancelGuestBookings,
  changeSettings,
  codeField,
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

let admin: APIRequestContext;

test.beforeAll(async () => {
  admin = await signedInClient(createAdmin());
});
test.beforeEach(forgetRequests);
test.afterEach(() => cancelGuestBookings(admin));
test.afterAll(() => admin.dispose());

const statusOnList = async (page: Page, number: string) => {
  await page.goto('/rooms?view=plan');
  return page.locator(`main a[href="/rooms/${number}"] [data-status]`);
};
const bookingId = async (email: string) => {
  const { data } = (await (await admin.get(`/api/admin/bookings?q=${email}`)).json()) as {
    data: { items: { id: string }[] };
  };
  const [first] = data.items;
  if (!first) throw new Error(`no booking of ${email}`);
  return first.id;
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

test('books without an account: nothing until the email is proven (AC-9)', async ({
  page,
  browser,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail('guest');
  await fillBooking(page, number, email);
  await sendBooking(page);

  const other = await newPage(browser);
  await expect(await statusOnList(other, number)).toHaveText('ว่าง');

  const code = await codeFor(email);
  await enterCode(page, `${code.slice(0, 3)} ${code.slice(3)}`);
  await expect(heading(page, `ส่งคำขอจองห้อง ${number} แล้ว`)).toBeFocused();
  // Also above the result: the page said that the room was free.
  await expect(page.getByRole('main').getByText('ติดจอง', { exact: true })).toBeVisible();
  await expect(await statusOnList(other, number)).toHaveText('ติดจอง');
  await other.context().close();

  // Nothing of the guest stays in the browser.
  const kept = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(kept).not.toContain('tr_pending');
  expect(kept).not.toContain(GUEST_NAME);

  await page.getByRole('link', { name: 'ดูการจองของฉัน' }).click();
  await expect(page).toHaveURL('/my/bookings');
  await expect(heading(page, `จองห้อง ${number}`)).toBeVisible();
  await expect(page.getByText('รออนุมัติ')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(GUEST_NAME);
  await expect(page.getByRole('main')).not.toContainText(email);

  await page.goto(`/rooms/${number}/book`);
  await expect(heading(page, 'ห้องนี้จองไม่ได้ในตอนนี้')).toBeVisible();
});

test('the link in the email works in another browser, and this page finds out (AC-46)', async ({
  page,
  browser,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail('guest');
  await fillBooking(page, number, email);
  await sendBooking(page);
  const link = linkIn(await waitForMail(email, { subject: 'รหัสยืนยัน' }), '/verify');

  // A mail scanner that fetches the link does not use it up.
  expect((await request.get(link)).status()).toBe(200);
  expect((await publicRoom(request, number)).status).toBe('AVAILABLE');

  const phone = await newPage(browser);
  await phone.goto(link);
  await expect(heading(phone, 'ส่งคำขอจองแล้ว')).toBeVisible();
  expect(phone.url()).not.toContain('token');
  await expect(heading(page, `ส่งคำขอจองห้อง ${number} แล้ว`)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('main')).toContainText('ลิงก์ในอีเมล');

  // The second press explains itself.
  const again = await newPage(browser);
  await again.goto(link);
  await expect(heading(again, 'ลิงก์นี้ใช้ไม่ได้แล้ว')).toBeVisible();
  await again.context().close();

  await phone.getByRole('link', { name: 'ดูการจองของฉัน' }).click();
  await expect(heading(phone, `จองห้อง ${number}`)).toBeVisible();
  await phone.context().close();
});

test('five wrong codes need a new one (AC-46)', async ({ page, request }) => {
  const [room] = await freeRooms(request, 1);
  const email = newEmail('guest');
  await fillBooking(page, room!.number, email);
  await sendBooking(page);
  const code = await codeFor(email);
  const wrong = code === '000000' ? '111111' : '000000';
  for (const left of [4, 3, 2, 1]) {
    await enterCode(page, wrong);
    await expect(codeField(page)).toHaveAccessibleDescription(new RegExp(`${left} ครั้ง`));
  }
  await enterCode(page, wrong);
  await expect(codeField(page)).toHaveAccessibleDescription(/ขอรหัสใหม่/);
  await enterCode(page, code);
  await expect(codeField(page)).toHaveAccessibleDescription(/ขอรหัสใหม่/);
  await expect(page.getByRole('button', { name: 'ขอรหัสใหม่' })).toBeDisabled();
  expect((await publicRoom(request, room!.number)).status).toBe('AVAILABLE');
});

test('a manage link shows one item, and why the dorm rejected it (AC-47)', async ({
  page,
  browser,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail('guest');
  await book(page, number, email);
  const link = linkIn(await waitForMail(email, { subject: 'ได้รับคำขอจอง' }), '/my/bookings');

  const other = await newPage(browser);
  await other.goto(link);
  await expect(other.getByText(/เห็นเฉพาะรายการนี้/)).toBeVisible();
  await expect(other.getByRole('main').getByRole('article')).toHaveCount(1);
  expect(other.url()).not.toContain('#m=');

  const reason = 'ห้องนี้ต้องปิดซ่อมก่อน';
  await post(admin, `/api/admin/bookings/${await bookingId(email)}/reject`, { reason });
  await other.reload();
  await expect(other.getByText('ปฏิเสธ', { exact: true })).toBeVisible();
  await expect(other.getByRole('main')).toContainText(reason);
  // The link ends with the booking.
  await other.context().clearCookies();
  await other.goto('about:blank');
  await other.goto(link);
  await expect(other.getByText(/รายการนี้สิ้นสุดแล้ว/)).toBeVisible();
  await expect(other.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
  await other.context().close();

  const mail = await waitForMail(email, { subject: /ไม่ได้รับ|ปฏิเสธ|ไม่อนุมัติ/ });
  expect(mail.text).toContain(reason);
  await page.goto('/my/bookings');
  await expect(page.getByText('ปฏิเสธ', { exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(reason);
});

test('a slip can follow later, and the booking be cancelled (AC-12)', async ({ page, request }) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  await book(page, number, newEmail('guest'));
  await page.goto('/my/bookings');

  await page.getByLabel(/แนบสลิป/).setInputFiles({
    name: 'slip.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('GIF89a and more'),
  });
  await expect(page.getByLabel(/แนบสลิป/)).toHaveAccessibleDescription(/ใช้ได้เฉพาะรูป/);
  await page.getByLabel(/แนบสลิป/).setInputFiles(await drawJpeg(page, 'slip.jpg', '#0a5fb4'));
  await page.getByRole('button', { name: 'ส่งสลิป' }).click();
  await expect(page.getByText(`ส่งสลิปของห้อง ${number} แล้ว`)).toBeVisible();
  const slip = page.getByRole('link', { name: /ดูสลิปที่แนบไว้/ });
  const url = await slip.getAttribute('href');
  expect(url).toMatch(/^\/api\/files\//);
  expect((await page.request.get(url!)).status()).toBe(200);
  expect((await request.get(url!)).status()).toBeGreaterThanOrEqual(401);

  await page.getByRole('button', { name: `ยกเลิกการจองห้อง ${number}` }).click();
  await expect(page.getByRole('dialog')).toContainText('1 ชั่วโมง');
  await page.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(page.getByText(`ยกเลิกการจองห้อง ${number} แล้ว`)).toBeVisible();
  await expect(page.getByText('คุณยกเลิกเอง')).toBeVisible();
  await expect(await statusOnList(page, number)).toHaveText('ว่าง');
});

test('an email has one booking at a time, however it is typed (AC-11), and waits after cancelling (AC-51)', async ({
  page,
  request,
}) => {
  const [first, second] = await freeRooms(request, 2);
  const email = newEmail('guest');
  await book(page, first!.number, email);

  await fillBooking(page, second!.number, email.toUpperCase());
  await sendBooking(page);
  await enterCode(page, await codeFor(email, 2));
  await expect(heading(page, 'คุณมีการจองอยู่แล้ว')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('1 รายการ');
  expect((await publicRoom(request, second!.number)).status).toBe('AVAILABLE');

  await page.getByRole('link', { name: 'ดูการจองของฉัน' }).click();
  await page.getByRole('button', { name: `ยกเลิกการจองห้อง ${first!.number}` }).click();
  await page.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(page.getByText('คุณยกเลิกเอง')).toBeVisible();
  await fillBooking(page, second!.number, email);
  await sendBooking(page);
  await enterCode(page, await codeFor(email, 3));
  await expect(heading(page, 'ยังจองใหม่ไม่ได้ตอนนี้')).toBeVisible();
  await expect(page.getByRole('main')).toContainText(/(60|59|58) นาที|1 ชั่วโมง/);
});

test('two people want one room: the second books another without a new code (AC-10)', async ({
  browser,
  request,
}) => {
  const [room] = await freeRooms(request, 2);
  const { number } = room!;
  const guests = await Promise.all(
    ['first', 'second'].map(async (name) => ({
      page: await newPage(browser),
      email: newEmail(name),
    })),
  );
  for (const { page, email } of guests) {
    await fillBooking(page, number, email);
    await sendBooking(page);
    await codeField(page).fill(await codeFor(email));
  }
  await Promise.all(
    guests.map(({ page }) => page.getByRole('button', { name: 'ยืนยันอีเมล' }).click()),
  );
  const sent = (page: Page) => heading(page, `ส่งคำขอจองห้อง ${number} แล้ว`);
  const taken = (page: Page) => heading(page, 'ห้องนี้เพิ่งถูกจอง');
  for (const { page } of guests) await expect(sent(page).or(taken(page))).toBeVisible();
  const lost = [];
  for (const { page } of guests) if (await taken(page).isVisible()) lost.push(page);
  expect(lost).toHaveLength(1);

  const loser = lost[0]!;
  const offer = loser.getByRole('list', { name: 'ห้องอื่นที่ยังว่าง' }).getByRole('button').first();
  const other = /จองห้อง (\S+)/.exec((await offer.innerText()) ?? '')?.[1];
  await offer.click();
  await expect(loser.getByLabel('ชื่อ-นามสกุล')).toHaveValue(GUEST_NAME);
  await loser.getByRole('checkbox', { name: /ยินยอม/ }).check();
  await loser.getByRole('button', { name: `จองห้อง ${other}`, exact: true }).click();
  await expect(heading(loser, `ส่งคำขอจองห้อง ${other} แล้ว`)).toBeVisible();
  for (const { page } of guests) await page.context().close();
});

test('the slip becomes necessary when the dorm says so, also with the form open (AC-52)', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const { number } = room!;
  const email = newEmail('guest');
  await fillBooking(page, number, email);
  await expect(page.getByText('จองฟรี ยังไม่ต้องโอนเงิน')).toBeVisible();
  await changeSettings(admin, { requireDepositSlip: true });
  try {
    await page.getByRole('button', { name: 'ส่งคำขอจอง' }).click({ timeout: 20_000 });
    await expect(page.getByLabel(/แนบสลิป/)).toHaveAccessibleDescription(/กรุณาแนบสลิป/);
    await expect(page.getByText('จองฟรี ยังไม่ต้องโอนเงิน')).toBeHidden();

    await page.goto(`/rooms/${number}`);
    await expect(page.getByText('จองฟรี ยังไม่ต้องโอนเงิน')).toHaveCount(0);
    await fillBooking(page, number, email);
    await page.getByLabel(/แนบสลิป/).setInputFiles(await drawJpeg(page, 'slip.jpg', '#0a5fb4'));
    await sendBooking(page);
    await enterCode(page, await codeFor(email));
    await expect(heading(page, `ส่งคำขอจองห้อง ${number} แล้ว`)).toBeVisible();
    await page.goto('/my/bookings');
    await expect(page.getByRole('link', { name: /ดูสลิปที่แนบไว้/ })).toBeVisible();
  } finally {
    await changeSettings(admin, { requireDepositSlip: false });
  }
});

test('a blocked contact is only asked to contact the dorm, after the code (AC-53)', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  const email = newEmail('guest');
  const { id } = await post<{ id: string }>(admin, '/api/admin/blocklist', {
    kind: 'EMAIL',
    value: email,
    reason: 'ทดสอบ',
  });
  try {
    await fillBooking(page, room!.number, email);
    await sendBooking(page);
    await enterCode(page, await codeFor(email));
    await expect(heading(page, 'กรุณาติดต่อหอพัก')).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(/บล็อก|ทดสอบ$/);
    expect((await publicRoom(request, room!.number)).status).toBe('AVAILABLE');
  } finally {
    await post(admin, `/api/admin/blocklist/${id}/unblock`, { reason: 'จบการทดสอบ' });
  }
});

test('shows the account to pay to, and copies its exact number (AC-44)', async ({
  page,
  context,
  request,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const [room] = await freeRooms(request, 1);
  await book(page, room!.number, newEmail('guest'));
  const { data: before } = (await (await admin.get('/api/admin/settings')).json()) as {
    data: Record<string, string | null>;
  };
  const names = ['paymentAccountName', 'paymentBankName', 'paymentAccountNumber', 'promptpayId'];
  try {
    await changeSettings(admin, {
      paymentAccountName: 'หอพักทดสอบ',
      paymentBankName: 'ธนาคารทดสอบ',
      paymentAccountNumber: '123-4-56789-0',
      promptpayId: '0812345678',
    });
    await page.goto('/my/bookings');
    await expect(page.getByText('ธนาคารทดสอบ')).toBeVisible();
    for (const [what, value] of [
      ['เลขบัญชี', '1234567890'],
      ['พร้อมเพย์', '0812345678'],
    ]) {
      await page.getByRole('button', { name: `คัดลอก${what}` }).click();
      await expect(page.getByText('คัดลอกแล้ว').last()).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    }
    await changeSettings(admin, Object.fromEntries(names.map((name) => [name, null])));
    await page.reload();
    await expect(page.getByText(/ยังไม่ได้ใส่บัญชีรับโอน/)).toBeVisible();
  } finally {
    await changeSettings(
      admin,
      Object.fromEntries(names.map((name) => [name, before[name] ?? null])),
    );
  }
});

test('cannot be sent without consent (AC-48), or before Turnstile has passed (AC-50)', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  await page.route('https://challenges.cloudflare.com/**', (route) => route.abort());
  await fillBooking(page, room!.number, newEmail('guest'));
  const submit = page.getByRole('button', { name: 'ส่งคำขอจอง' });
  await expect(page.getByText('ตรวจสอบความปลอดภัยไม่สำเร็จ')).toBeVisible();
  await expect(submit).toBeDisabled();

  await page.unroute('https://challenges.cloudflare.com/**');
  await page.getByRole('button', { name: 'ลองตรวจสอบอีกครั้ง' }).click();
  await expect(submit).toBeEnabled({ timeout: 20_000 });
  await page.getByRole('checkbox', { name: /ยินยอม/ }).uncheck();
  await submit.click();
  await expect(page.getByRole('checkbox', { name: /ยินยอม/ })).toHaveAccessibleDescription(
    /กรุณายินยอม/,
  );
  await expect(codeField(page)).toBeHidden();
});

test('the page is the same for somebody who is signed in to an account', async ({ request }) => {
  const [room] = await freeRooms(request, 1);
  const path = `/rooms/${room!.number}/book`;
  const main = async (client: APIRequestContext) =>
    /<main[\s\S]*<\/main>/.exec(await (await client.get(path)).text())?.[0];
  const asGuest = await main(request);
  expect(asGuest).toContain('name="contactEmail"');
  expect(await main(admin)).toBe(asGuest);
});

test('a short loss of the network keeps the form, which can be sent soon after (AC-57)', async ({
  page,
  request,
}) => {
  const [room] = await freeRooms(request, 1);
  await fillBooking(page, room!.number, newEmail('guest'));
  const send = page.getByRole('button', { name: 'ส่งคำขอจอง' });
  await expect(send).toBeEnabled({ timeout: 20_000 });
  await page.context().setOffline(true);
  await send.click();
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(send).toBeDisabled();
  await page.context().setOffline(false);
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByLabel('ชื่อ-นามสกุล')).toHaveValue(GUEST_NAME);
  await sendBooking(page);
});
