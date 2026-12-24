import { type APIRequestContext, type Browser, expect, type Page } from '@playwright/test';

import { createAdmin, newEmail, signedInClient } from './support/accounts.ts';
import { allRooms, publicRoom } from './support/api.ts';
import {
  codeField,
  codeFor,
  enterCode,
  forgetRequests,
  freeRooms,
  GUEST_NAME,
  heading,
} from './support/bookings.ts';
import { linkIn, waitForMail } from './support/mailpit.ts';
import { test } from './support/test.ts';
import {
  askToVisit,
  cancelGuestVisits,
  chooseSlot,
  fillVisit,
  roomBox,
  sendVisit,
  SENT,
  slotRadio,
  visitSlots,
  withSchedule,
} from './support/visits.ts';

let admin: APIRequestContext;
test.beforeAll(async () => {
  admin = await signedInClient(createAdmin());
});
test.beforeEach(forgetRequests);
test.afterEach(() => cancelGuestVisits(admin));
test.afterAll(() => admin.dispose());

const newPage = async (browser: Browser) => (await browser.newContext()).newPage();
const main = (page: Page) => page.getByRole('main');
const numbersOf = async (request: APIRequestContext, count: number) =>
  (await freeRooms(request, count)).map(({ number }) => number);
/** A free slot that will not pass while the test runs. */
const laterSlot = async (request: APIRequestContext, index = 0) => {
  const free = (await visitSlots(request)).filter(
    ({ remaining, startsAt }) => remaining > 0 && Date.parse(startsAt) > Date.now() + 10 * 60_000,
  );
  return free[index]!.startsAt;
};
const statuses = async (request: APIRequestContext) =>
  (await allRooms(request)).map(({ number, status }) => `${number} ${status}`);

test('asks for a viewing of two rooms, which holds neither, and cancels it (AC-55)', async ({
  page,
  browser,
  request,
}) => {
  const rooms = await numbersOf(request, 2);
  const before = await statuses(request);
  const email = newEmail('visitor');
  await fillVisit(page, { rooms, startsAt: await laterSlot(request), email });
  await expect(main(page).getByText('นัดดูห้องไม่ล็อกห้อง')).toBeVisible();
  await sendVisit(page);
  await enterCode(page, await codeFor(email));

  await expect(heading(page, SENT)).toBeFocused();
  await expect(main(page).getByText('นัดดูห้องไม่ล็อกห้อง')).toBeVisible();
  await expect(main(page)).toContainText([...rooms].sort().join(', '));
  await expect(page.getByRole('link', { name: `จองห้อง ${rooms[1]}` })).toHaveAttribute(
    'href',
    `/rooms/${rooms[1]}/book`,
  );
  expect(await statuses(request)).toEqual(before);
  await page.goto('/rooms?view=plan');
  for (const number of rooms) {
    await expect(page.locator(`main a[href="/rooms/${number}"] [data-status]`)).toHaveText('ว่าง');
  }
  // Nothing of the guest stays in the browser.
  const kept = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(kept).not.toContain('tr_');
  expect(kept).not.toContain(GUEST_NAME);

  await page.goto('/my/bookings');
  await expect(page.getByRole('heading', { level: 3, name: /^นัดดูห้อง/ })).toHaveCount(1);
  await expect(page.getByText('รอหอพักยืนยัน')).toBeVisible();

  // A second viewing with the same email.
  await fillVisit(page, { rooms, startsAt: await laterSlot(request, 3), email });
  await sendVisit(page);
  await enterCode(page, await codeFor(email, 2));
  await expect(heading(page, 'คุณมีนัดดูห้องอยู่แล้ว')).toBeVisible();
  await expect(main(page)).toContainText('อยู่แล้ว 1 นัด');
  await expect(page.getByRole('link', { name: 'ดูนัดของฉัน' })).toHaveAttribute(
    'href',
    '/my/bookings',
  );

  const mail = await waitForMail(email, { subject: 'ได้รับคำขอนัดดูห้อง' });
  const phone = await newPage(browser);
  await phone.goto(linkIn(mail, '/my/bookings'));
  await phone.getByRole('button', { name: 'ยกเลิกนัดดูห้อง' }).click();
  await phone.getByRole('button', { name: 'ยืนยันการยกเลิก' }).click();
  await expect(phone.getByText('คุณยกเลิกเอง')).toBeVisible();
  await phone.context().close();
});

test('two people want the last place of a slot: the second takes another without a new code (AC-54)', async ({
  browser,
  request,
}) => {
  await withSchedule(admin, { capacityPerSlot: 1 }, async () => {
    const [room] = await numbersOf(request, 1);
    const startsAt = await laterSlot(request);
    const guests = await Promise.all(
      ['first', 'second'].map(async (name) => ({
        page: await newPage(browser),
        email: newEmail(name),
      })),
    );
    for (const { page, email } of guests) {
      await fillVisit(page, { rooms: [room!], startsAt, email });
      await sendVisit(page);
      await codeField(page).fill(await codeFor(email));
    }
    await Promise.all(
      guests.map(({ page }) => page.getByRole('button', { name: 'ยืนยันอีเมล' }).click()),
    );
    const sent = (page: Page) => heading(page, SENT);
    const full = (page: Page) => page.getByText('รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น');
    for (const { page } of guests) await expect(sent(page).or(full(page))).toBeVisible();
    const lost = [];
    for (const { page } of guests) if (await full(page).isVisible()) lost.push(page);
    expect(lost).toHaveLength(1);

    const loser = lost[0]!;
    await expect(slotRadio(loser, startsAt)).toBeDisabled();
    await expect(loser.getByLabel('ชื่อ-นามสกุล')).toHaveValue(GUEST_NAME);
    await expect(roomBox(loser, room!)).toBeChecked();
    await loser
      .getByRole('button', { name: /^วัน.* น\.$/ })
      .first()
      .click();
    await loser.getByRole('checkbox', { name: /ยินยอม/ }).check();
    await loser.getByRole('button', { name: 'นัดดูห้อง', exact: true }).click();
    await expect(sent(loser)).toBeVisible();
    for (const { page } of guests) await page.context().close();
  });
});

test('a slot that fills up while the form is open costs nothing that was typed (AC-54)', async ({
  page,
  browser,
  request,
}) => {
  await withSchedule(admin, { capacityPerSlot: 1 }, async () => {
    const rooms = await numbersOf(request, 1);
    const startsAt = await laterSlot(request);
    await fillVisit(page, { rooms, startsAt, email: newEmail('slow') });
    const quick = await newPage(browser);
    await askToVisit(quick, { rooms, startsAt, email: newEmail('quick') });
    await quick.context().close();

    await page.getByRole('button', { name: 'ส่งคำขอนัดดูห้อง' }).click({ timeout: 20_000 });
    await expect(page.getByText('รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น')).toBeVisible();
    await expect(slotRadio(page, startsAt)).toBeDisabled();
    await expect(page.getByRole('radio', { name: /เต็ม$/ }).first()).toBeVisible();
    await expect(page.getByLabel('ชื่อ-นามสกุล')).toHaveValue(GUEST_NAME);
    await chooseSlot(page, await laterSlot(request));
    await sendVisit(page);
  });
});

test('offers no slot that has passed, and no day that is closed (AC-54)', async ({
  page,
  request,
}) => {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', {
      timeZone: 'Asia/Bangkok',
    });
  const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    startTime: '00:00',
    endTime: '23:59',
  }));
  const changes = { hours, horizonDays: 3, closures: [{ date: day(2), note: null }] };
  await withSchedule(admin, changes, async () => {
    const [room] = await numbersOf(request, 1);
    await page.goto(`/visit?room=${room}`);
    const radios = page.locator('input[name="slotStartsAt"]');
    // evaluateAll() does not wait for the page.
    await expect(radios.first()).toBeAttached();
    const starts = await radios.evaluateAll((radios) =>
      radios.map((radio) => (radio as HTMLInputElement).value),
    );
    expect(starts.length).toBeGreaterThan(0);
    for (const start of starts) expect(Date.parse(start)).toBeGreaterThan(Date.now() - 5_000);
    const chip = (date: string) => page.locator(`input[name="visitDay"][value="${date}"]`);
    await expect(chip(day(1))).toBeEnabled();
    await expect(chip(day(2))).toHaveCount(0);
    await expect(chip(day(3))).toBeEnabled();
    await expect(chip(day(4))).toHaveCount(0);
  });
});

test('the link in the email works in another browser, and this page finds out (AC-46)', async ({
  page,
  browser,
  request,
}) => {
  const email = newEmail('visitor');
  const rooms = await numbersOf(request, 1);
  await fillVisit(page, { rooms, startsAt: await laterSlot(request), email });
  await sendVisit(page);
  const link = linkIn(await waitForMail(email, { subject: 'รหัสยืนยัน' }), '/verify');
  const phone = await newPage(browser);
  await phone.goto(link);
  await expect(heading(phone, SENT)).toBeVisible();
  await expect(main(phone)).toContainText('นัดดูห้องไม่ล็อกห้อง');
  await expect(phone.getByRole('link', { name: 'จองห้องนี้' })).toHaveAttribute(
    'href',
    `/rooms/${rooms[0]}/book`,
  );
  await expect(heading(page, SENT)).toBeVisible({ timeout: 10_000 });
  await expect(main(page)).toContainText('ลิงก์ในอีเมล');
  await phone.context().close();
});

test('cannot be sent before Turnstile has passed (AC-50), or without consent (AC-48)', async ({
  page,
  request,
}) => {
  await page.route('https://challenges.cloudflare.com/**', (route) => route.abort());
  await fillVisit(page, {
    rooms: await numbersOf(request, 1),
    startsAt: await laterSlot(request),
    email: newEmail('visitor'),
  });
  const submit = page.getByRole('button', { name: 'ส่งคำขอนัดดูห้อง' });
  await expect(page.getByText('ตรวจสอบความปลอดภัยไม่สำเร็จ')).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.unroute('https://challenges.cloudflare.com/**');
  await page.getByRole('button', { name: 'ลองตรวจสอบอีกครั้ง' }).click();
  await expect(submit).toBeEnabled({ timeout: 20_000 });

  const consent = page.getByRole('checkbox', { name: /ยินยอม/ });
  await consent.uncheck();
  await submit.click();
  await expect(consent).toHaveAccessibleDescription(/กรุณายินยอม/);
  await expect(codeField(page)).toBeHidden();
});

test('a room page offers a viewing beside the booking, only while the dorm takes them (AC-57)', async ({
  page,
  request,
}) => {
  const [number] = await numbersOf(request, 1);
  const taken = (await allRooms(request)).find(({ status }) => status !== 'AVAILABLE')!;
  const visit = page.getByRole('link', { name: 'นัดดูห้อง', exact: true });
  const book = page.getByRole('link', { name: 'จองห้องนี้' });
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`/rooms/${number}`);
    await expect(visit).toHaveCount(1);
    await expect(visit).toBeVisible();
    await expect(book).toBeVisible();
    await page.goto(`/rooms/${taken.number}`);
    await expect(visit).toHaveCount(0);
  }
  await page.goto(`/rooms/${number}`);
  await visit.click();
  await expect(page).toHaveURL(`/visit?room=${number}`);
  await expect(roomBox(page, number!)).toBeChecked();

  await withSchedule(admin, { visitsEnabled: false }, async () => {
    await page.goto(`/rooms/${number}`);
    await expect(book).toBeVisible();
    await expect(visit).toHaveCount(0);
    expect((await page.goto('/visit'))?.status()).toBe(200);
    await expect(heading(page, 'ยังไม่เปิดรับนัดดูห้องทางเว็บ')).toBeVisible();
    await expect(main(page).getByRole('link', { name: /^โทร/ })).toBeVisible();
    await expect(page.getByLabel('ชื่อ-นามสกุล')).toHaveCount(0);
  });
  expect((await publicRoom(request, number!)).status).toBe('AVAILABLE');
});
