import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import {
  checkIn,
  checkOut,
  type CheckedIn,
  createAdmin,
  type Credentials,
  fillLogin,
  newEmail,
  openAs,
  post,
  setFirstPassword,
  signedInClient,
} from './support/accounts.ts';
import { bookFor, restoreDorm } from './support/admin-bookings.ts';
import { allRooms } from './support/api.ts';
import {
  cancelGuestBookings,
  codeField,
  codeFor,
  enterCode,
  fillBooking,
  forgetRequests,
  freeRooms,
  heading,
  sendBooking,
} from './support/bookings.ts';
import { test } from './support/test.ts';
import {
  askToVisit,
  cancelGuestVisits,
  daysAgo,
  makeVisit,
  visitSlots,
  withSchedule,
} from './support/visits.ts';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe violations of impact serious or critical, as "rule: target" lines for a readable failure. */
async function seriousViolations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.target.join(' ')}`));
}

/** No such violation, and nothing that makes the page scroll sideways. */
async function check(page: Page): Promise<void> {
  expect(await seriousViolations(page), page.url()).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `sideways scroll at ${page.url()}`).toBe(0);
}

/** Presses Tab until `target` has focus; fails after `max` presses. */
async function tabTo(page: Page, target: Locator, max: number): Promise<number> {
  for (let presses = 1; presses <= max; presses += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return presses;
  }
  throw new Error(`Tab did not reach the element in ${max} presses`);
}

for (const viewport of [
  { width: 360, height: 740 },
  { width: 1280, height: 800 },
]) {
  test.describe(`at ${viewport.width}px`, () => {
    test.use({ viewport });

    for (const path of ['/', '/rooms', '/rooms?view=plan']) {
      test(`${path} has no serious or critical axe violation`, async ({ page }) => {
        await page.goto(path);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  });
}

test('the floor-plan summary sheet has no serious or critical axe violation', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/rooms?view=plan');
  await page.locator('main a[href^="/rooms/"]').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('a bad filter value has no serious or critical axe violation', async ({ page }) => {
  await page.goto('/rooms?min=abc');
  await expect(page.getByText('ตัวกรองไม่ถูกต้อง')).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test('Tab reaches the skip link first, then the filters and the room cards', async ({ page }) => {
  await page.goto('/rooms');

  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'ข้ามไปยังเนื้อหาหลัก' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();

  await tabTo(page, page.getByLabel('ประเภทห้อง'), 10);
  await tabTo(page, page.getByLabel('เฉพาะห้องว่าง'), 5);
  await tabTo(page, page.locator('main article a').first(), 20);
});

test('Tab reaches the floor-plan rooms, and Enter opens the summary sheet', async ({ page }) => {
  await page.goto('/rooms?view=plan');
  const firstRoom = page.locator('main a[href^="/rooms/"]').first();
  await tabTo(page, firstRoom, 30);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(firstRoom).toBeFocused();
});

test.describe('room pages', () => {
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1440, height: 900 },
  ]) {
    test(`an available and a taken room at ${viewport.width}px have no serious or critical axe violation`, async ({
      page,
      request,
    }) => {
      await page.setViewportSize(viewport);
      const rooms = await allRooms(request);
      for (const room of [
        rooms.find((r) => r.status === 'AVAILABLE'),
        rooms.find((r) => r.status !== 'AVAILABLE'),
      ]) {
        if (!room) throw new Error('the seeded dorm needs a free and a taken room');
        await page.goto(`/rooms/${room.number}`);
        expect(await seriousViolations(page), `/rooms/${room.number}`).toEqual([]);
      }
    });
  }

  test('the full-screen gallery has no serious or critical axe violation', async ({
    page,
    request,
  }) => {
    const room = (await allRooms(request)).find((r) => r.status === 'AVAILABLE');
    if (!room) throw new Error('the seeded dorm has no available room');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`/rooms/${room.number}`);
    await page
      .getByRole('list', { name: `รูปห้อง ${room.number}` })
      .getByRole('link')
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test('the pages of a taken room and of no room have no serious or critical axe violation', async ({
    page,
    request,
  }) => {
    const room = (await allRooms(request)).find((r) => r.status !== 'AVAILABLE');
    if (!room) throw new Error('the seeded dorm has no taken room');
    for (const path of [`/rooms/${room.number}/book`, '/rooms/9999', '/no-such-page']) {
      await page.goto(path);
      expect(await seriousViolations(page), path).toEqual([]);
    }
  });

  test('Tab reaches the gallery, and Enter opens a picture full screen', async ({
    page,
    request,
  }) => {
    const room = (await allRooms(request)).find((r) => r.status === 'AVAILABLE');
    if (!room) throw new Error('the seeded dorm has no available room');
    await page.goto(`/rooms/${room.number}`);
    const first = page
      .getByRole('list', { name: `รูปห้อง ${room.number}` })
      .getByRole('link')
      .first();
    await tabTo(page, first, 10);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(first).toBeFocused();
  });
});

test.describe('login and account pages', () => {
  let admin: APIRequestContext;
  let resident: CheckedIn;
  let account: Credentials;
  test.beforeAll(async () => {
    admin = await signedInClient(createAdmin());
    resident = await checkIn(admin, 'a11y');
    account = await setFirstPassword(resident);
  });
  test.afterAll(async () => {
    await checkOut(admin, resident);
    await admin.dispose();
  });

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`have no serious or critical axe violation at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const path of ['/forgot-password', '/reset-password', '/set-password#token=x']) {
        await page.goto(path);
        await check(page);
      }
      await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
      await expect(page.getByLabel('รหัสผ่านใหม่', { exact: true })).toBeFocused();
      await check(page);

      await page.goto('/login');
      await check(page);
      await fillLogin(page, { ...account, password: 'wrong' });
      await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
      await check(page);
      await fillLogin(page, account);
      await expect(page).toHaveURL('/resident');
      await page.getByRole('button', { name: 'บัญชี' }).click();
      await check(page);
      for (const path of ['/my/account', '/change-password', '/forbidden']) {
        await page.goto(path);
        await check(page);
      }
    });
  }
});

test.describe('booking without an account', () => {
  let admin: APIRequestContext;
  test.beforeAll(async () => {
    admin = await signedInClient(createAdmin());
  });
  test.beforeEach(forgetRequests);
  test.afterEach(() => cancelGuestBookings(admin));
  test.afterAll(() => admin.dispose());

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`has no serious or critical axe violation at ${viewport.width}px`, async ({
      page,
      request,
    }) => {
      test.slow();
      await page.setViewportSize(viewport);
      const [room] = await freeRooms(request, 1);
      if (!room) throw new Error('unreachable');
      const email = newEmail('a11y-guest');
      await page.goto(`/rooms/${room.number}/book`);
      const submit = page.getByRole('button', { name: 'ส่งคำขอจอง' });
      await expect(submit).toBeEnabled({ timeout: 20_000 });
      await check(page);
      await submit.click();
      await expect(page.getByLabel('ชื่อ-นามสกุล')).toBeFocused();
      await check(page);

      await fillBooking(page, room.number, email);
      await sendBooking(page);
      await expect(heading(page, 'กรอกรหัสจากอีเมล')).toBeFocused();
      await check(page);
      const code = await codeFor(email);
      await enterCode(page, code === '000000' ? '111111' : '000000');
      await expect(codeField(page)).toBeFocused();
      await check(page);
      await enterCode(page, code);
      await expect(heading(page, /ส่งคำขอจองห้อง/)).toBeFocused();
      await check(page);

      await page.goto('/my/bookings');
      await expect(heading(page, `จองห้อง ${room.number}`)).toBeVisible();
      await check(page);
      await page.getByRole('button', { name: /^ยกเลิกการจอง/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check(page);

      await page.context().clearCookies();
      for (const path of ['/my/bookings', '/verify', '/verify#token=x', '/my/bookings#m=x']) {
        await page.goto('about:blank');
        await page.goto(path);
        await expect(page.getByRole('main').getByText(/^กำลัง(ยืนยัน|เปิด)/)).toHaveCount(0);
        await check(page);
      }
    });
  }
});

test.describe('a viewing', () => {
  let admin: APIRequestContext;
  test.beforeAll(async () => {
    admin = await signedInClient(createAdmin());
  });
  test.beforeEach(forgetRequests);
  test.afterEach(() => cancelGuestVisits(admin));
  test.afterAll(() => admin.dispose());

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`has no serious or critical axe violation at ${viewport.width}px`, async ({
      page,
      request,
    }) => {
      test.slow();
      await page.setViewportSize(viewport);
      await page.goto('/visit');
      const submit = page.getByRole('button', { name: 'ส่งคำขอนัดดูห้อง' });
      await expect(submit).toBeEnabled({ timeout: 20_000 });
      await check(page);
      await submit.click();
      await expect(page.locator('input[name="roomNumbers"]').first()).toBeFocused();
      await check(page);

      const rooms = (await freeRooms(request, 5)).map(({ number }) => number);
      const free = (await visitSlots(request)).filter(({ remaining }) => remaining > 0);
      const { startsAt } = free.at(-1)!;
      await withSchedule(admin, { capacityPerSlot: 1 }, async () => {
        await askToVisit(page, { rooms, startsAt, email: newEmail('a11y-visit') });
        await expect(page.getByRole('link', { name: `จองห้อง ${rooms[0]}` })).toBeVisible();
        await check(page);
        // With a full slot, and five rooms chosen.
        await page.goto(`/visit?room=${rooms[0]}`);
        const day = new Date(startsAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
        await page.locator(`input[name="visitDay"][value="${day}"]`).check();
        await page.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' }).click();
        for (const number of rooms) {
          await page.locator(`input[name="roomNumbers"][value="${number}"]`).check();
        }
        await expect(page.getByText('ครบ 5 ห้องแล้ว')).toBeVisible();
        await check(page);
      });
      await withSchedule(admin, { visitsEnabled: false }, async () => {
        await page.goto('/visit');
        await expect(heading(page, 'ยังไม่เปิดรับนัดดูห้องทางเว็บ')).toBeVisible();
        await check(page);
      });
    });
  }
});

test.describe('the back office', () => {
  let account: Credentials;
  test.beforeAll(() => {
    account = createAdmin('a11y');
  });

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    test(`has no serious or critical axe violation at ${viewport.width}px`, async ({ page }) => {
      test.slow();
      await page.setViewportSize(viewport);
      await page.goto('/login?next=/admin');
      await fillLogin(page, account);
      await expect(page).toHaveURL('/admin');
      for (const path of ['/admin', '/admin/notifications', '/admin/rooms/archived']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await check(page);
      }
      await page.getByRole('button', { name: /^การแจ้งเตือน/ }).click();
      await check(page);
      await page.keyboard.press('Escape');
      if (viewport.width < 1024) {
        await page.getByRole('button', { name: 'เมนู', exact: true }).click();
        await check(page);
        await page.keyboard.press('Escape');
      }

      await page.goto('/admin/rooms');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await check(page);
      const main = page.getByRole('main');
      const dialog = page.getByRole('dialog');
      const steps = [
        [main.getByRole('button', { name: 'เพิ่มชั้น' })],
        [main.getByRole('button', { name: 'เพิ่มห้องหลายห้อง' })],
        [main.getByRole('button', { name: /^จัดการ/ }).first()],
        [
          main.getByRole('button', { name: /^จัดการ/ }).first(),
          dialog.getByRole('button', { name: 'เพิ่มห้องเดียว' }),
        ],
        [main.getByRole('button', { name: /^ห้อง / }).first()],
        [
          main.getByRole('button', { name: /^ห้อง / }).first(),
          dialog.getByRole('button', { name: 'แก้ไขข้อมูลห้อง' }),
        ],
        [
          main.getByRole('button', { name: /^ห้อง / }).first(),
          dialog.getByRole('button', { name: 'ลบห้องนี้' }),
        ],
      ];
      for (const presses of steps) {
        for (const button of presses) await button.click();
        await expect(dialog.getByText(/^กำลัง/)).toHaveCount(0);
        await check(page);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
      await main.getByRole('button', { name: /^ห้อง / }).first().click();
      await dialog.getByRole('button', { name: 'รูปของห้อง' }).click();
      await expect(dialog.getByRole('heading', { name: /^รูปของห้อง/ })).toBeVisible();
      await expect(dialog.getByLabel('เพิ่มรูป', { exact: true })).toBeAttached();
      await check(page);
      await page.keyboard.press('Escape');

      await main.getByRole('button', { name: 'เลือกหลายห้อง' }).click();
      await main.getByRole('checkbox').first().check();
      await check(page);

      await page.goto('/admin/rooms/types');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await check(page);
      await main.getByRole('button', { name: 'เพิ่มประเภทห้อง' }).click();
      await dialog.getByRole('button', { name: 'บันทึก' }).click();
      await expect(dialog.getByRole('textbox', { name: /^ชื่อประเภท/ })).toBeFocused();
      await check(page);
      await page.keyboard.press('Escape');
      // One with photos: the seed has types without.
      const manage = main
        .getByRole('listitem')
        .filter({ hasText: /\d รูป/ })
        .first()
        .getByRole('button', { name: /^จัดการ/ });
      for (const step of [null, 'แก้ไขข้อมูล', 'แปลนห้อง', 'เลิกใช้ประเภทนี้', 'รูปของประเภทนี้']) {
        await manage.click();
        if (step) await dialog.getByRole('button', { name: step }).click();
        await check(page);
        if (step === 'รูปของประเภทนี้') {
          // The steps of one, and a file that is refused.
          await dialog.getByLabel('เพิ่มรูป', { exact: true }).setInputFiles({
            name: 'a.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 no'),
          });
          await expect(dialog.getByRole('button', { name: 'เอาออก a.pdf' })).toBeVisible();
          await check(page);
          for (const action of [/^แก้ไข รูปที่ 1/, /^ลบ รูปที่ 1/]) {
            await dialog.getByRole('button', { name: action }).click();
            await check(page);
            await dialog.getByRole('button', { name: /^(กลับโดยไม่บันทึก|ยกเลิก)$/ }).click();
          }
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    });
  }
});

test.describe('the bookings of the back office', () => {
  const PREFIX = 'a11y-abk';
  let account: Credentials;
  let admin: APIRequestContext;
  test.beforeAll(async () => {
    account = createAdmin('a11y-bookings');
    admin = await signedInClient(account);
  });
  test.afterEach(() => restoreDorm(admin, PREFIX));
  test.afterAll(() => admin.dispose());

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`have no serious or critical axe violation at ${viewport.width}px`, async ({
      page,
      request,
    }) => {
      test.slow();
      await page.setViewportSize(viewport);
      const [first, second] = await freeRooms(request, 2);
      const pending = await bookFor(admin, first!.number, newEmail(PREFIX));
      const approved = await bookFor(admin, second!.number, newEmail(PREFIX));
      await post(admin, `/api/admin/bookings/${approved.id}/approve`);
      const resident = await checkIn(admin, PREFIX);
      await post(admin, '/api/admin/blocklist', {
        kind: 'EMAIL',
        value: newEmail(PREFIX),
        reason: 'ทดสอบ',
      });

      await openAs(page, account, '/admin/bookings');
      const main = page.getByRole('main');
      const dialog = page.getByRole('dialog');
      const press = (name: string) =>
        dialog.getByRole('button', { name, exact: true }).first().click();
      const checkDialog = async () => {
        await expect(dialog.getByText(/^กำลัง/)).toHaveCount(0);
        await check(page);
      };
      await check(page);
      await main.getByRole('button', { name: 'สร้างการจองแทน' }).click();
      await checkDialog();
      await press('สร้างการจอง');
      await expect(dialog.getByRole('combobox', { name: 'ห้อง' })).toBeFocused();
      await checkDialog();
      await page.keyboard.press('Escape');

      for (const [url, steps] of [
        [`/admin/bookings?id=${pending.id}`, ['อนุมัติ', 'ปฏิเสธ', 'บล็อกอีเมลนี้']],
        [`/admin/bookings?id=${approved.id}`, ['เช็กอิน', 'ยกเลิกการจอง']],
        [`/admin/residents?id=${resident.tenancyId}`, ['เช็กเอาต์']],
      ] as const) {
        await page.goto(url);
        await checkDialog();
        for (const step of steps) {
          await press(step);
          await checkDialog();
          await press('กลับ');
        }
      }
      for (const path of ['/admin/residents', '/admin/blocklist', '/admin/bookings?page=99']) {
        await page.goto(path);
        await check(page);
      }
      await page.goto('/admin/blocklist');
      await main.getByRole('button', { name: 'บล็อกผู้ติดต่อ' }).click();
      await press('บล็อก');
      await checkDialog();
    });
  }
});

test.describe('the viewings of the back office', () => {
  const PREFIX = 'a11y-avs';
  let account: Credentials;
  let admin: APIRequestContext;
  test.beforeAll(async () => {
    account = createAdmin('a11y-visits');
    admin = await signedInClient(account);
  });
  test.afterEach(async () => {
    await cancelGuestVisits(admin);
    await restoreDorm(admin, PREFIX);
  });
  test.afterAll(() => admin.dispose());

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`have no serious or critical axe violation at ${viewport.width}px`, async ({
      page,
      request,
    }) => {
      test.slow();
      await page.setViewportSize(viewport);
      const rooms = (await freeRooms(request, 5)).map(({ number }) => number);
      const { startsAt } = (await visitSlots(request)).at(-1)!;
      const visit = { rooms, email: newEmail(PREFIX), note: 'มาดู 2 คน\nขอจอดรถ 1 คัน' };
      const next = await makeVisit({ ...visit, startsAt });
      const begun = await makeVisit({ ...visit, startsAt: daysAgo(1), email: newEmail(PREFIX) });
      const over = await makeVisit({ ...visit, startsAt: daysAgo(2), email: newEmail(PREFIX) });
      await post(admin, `/api/admin/visits/${over}/attended`);

      await openAs(page, account, '/admin/visits');
      const dialog = page.getByRole('dialog');
      const day = new Date(startsAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
      await check(page);
      await withSchedule(admin, { visitsEnabled: false }, async () => {
        for (const view of ['day', 'week']) {
          await page.goto(`/admin/visits?date=${day}&view=${view}`);
          await expect(page.getByRole('main')).toContainText('ปิดรับนัดอยู่');
          await check(page);
        }
        await page.goto(`/admin/visits?id=${next}`);
        await expect(dialog).toContainText('ปิดรับนัดอยู่');
        await check(page);
        await dialog.getByRole('button', { name: 'เลื่อนนัด' }).click();
        await expect(dialog).toContainText('ไม่มีรอบว่าง');
        await check(page);
      });
      for (const [id, steps] of [
        [next, ['ยืนยันนัด', 'เลื่อนนัด', 'ยกเลิกนัด']],
        [begun, ['มาแล้ว', 'ไม่มา']],
        [over, ['จองให้เลย']],
      ] as const) {
        await page.goto(`/admin/visits?id=${id}`);
        for (const step of steps) {
          await dialog.getByRole('button', { name: step, exact: true }).click();
          await expect(dialog.getByText(/^กำลัง/)).toHaveCount(0);
          await check(page);
          if (step === 'เลื่อนนัด' || step === 'จองให้เลย') {
            // Nothing is chosen yet.
            await dialog.getByRole('button', { name: step, exact: true }).click();
            await expect(dialog.getByRole('radiogroup').last()).toBeFocused();
            await check(page);
          }
          await dialog.getByRole('button', { name: 'กลับ', exact: true }).click();
        }
      }
    });
  }
});

test.describe('the settings and accounts of the back office', () => {
  const PREFIX = 'a11y-set';
  let account: Credentials;
  let admin: APIRequestContext;
  test.beforeAll(async () => {
    account = createAdmin(PREFIX);
    admin = await signedInClient(account);
  });
  test.afterAll(() => admin.dispose());

  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(`have no serious or critical axe violation at ${viewport.width}px`, async ({ page }) => {
      test.slow();
      await page.setViewportSize(viewport);
      await openAs(page, account, '/admin/settings');
      const main = page.getByRole('main');
      const dialog = page.getByRole('dialog');
      const press = (name: string | RegExp) => main.getByRole('button', { name }).first().click();
      const pressIn = (name: string | RegExp) =>
        dialog.getByRole('button', { name }).first().click();

      // Nothing is saved here.
      const tabs = main.getByRole('navigation', { name: 'หมวดการตั้งค่า' }).getByRole('link');
      const count = 10;
      await expect(tabs).toHaveCount(count);
      for (let index = 0; index < count; index += 1) {
        await tabs.nth(index).click();
        await expect(tabs.nth(index)).toHaveAttribute('aria-current', 'page');
        await check(page);
        const add = main.getByRole('button', {
          name: /^เพิ่ม(สถานที่|ค่าแรกเข้า|จุดเด่น|สิ่งอำนวย)/,
        });
        if ((await add.count()) === 0) continue;
        await add.click();
        await pressIn('บันทึก');
        await expect(dialog.locator('[aria-invalid="true"]').first()).toBeVisible();
        await check(page);
        await page.keyboard.press('Escape');
        const edit = main.getByRole('button', { name: /^แก้ไข / });
        if ((await edit.count()) === 0) continue;
        await edit.first().click();
        await pressIn(/^(ลบ|เลิกใช้)/);
        await check(page);
        await page.keyboard.press('Escape');
      }

      // Unsaved, wrong, and asked before it is saved or left.
      await page.goto('/admin/settings?tab=payment');
      const number = main.getByRole('textbox', { name: /^เลขบัญชี/ });
      await number.fill('12');
      await press('บันทึกบัญชีรับโอน');
      await expect(number).toHaveAttribute('aria-invalid', 'true');
      await check(page);
      await number.fill('000-1-23456-7');
      await main.getByRole('textbox', { name: /^ธนาคาร/ }).fill('ธนาคารทดสอบ');
      await main.getByRole('textbox', { name: /^ชื่อบัญชี/ }).fill('หอพักทดสอบ');
      await press('บันทึกบัญชีรับโอน');
      await expect(dialog).toBeVisible();
      await check(page);
      await pressIn('กลับไปแก้');
      await page.keyboard.press('Escape');
      await main.getByRole('link', { name: /^ตารางรับนัด/ }).click();
      await press('เพิ่มช่วงเวลา');
      await press('เพิ่มวันหยุด');
      await press('บันทึกตารางรับนัด');
      await check(page);
      await main.getByRole('button', { name: 'ยกเลิกการแก้ไข' }).click();
      await main.getByRole('link', { name: /^การรับชำระ/ }).click();
      await main.getByRole('button', { name: 'ยกเลิกการแก้ไข' }).click();

      const resident = await checkIn(admin, PREFIX);
      try {
        await page.goto(`/admin/users?q=${encodeURIComponent(resident.email)}`);
        await check(page);
        await press(resident.fullName);
        await check(page);
        await pressIn('แก้ไขข้อมูล');
        await check(page);
        await pressIn('กลับ');
        await pressIn('รีเซ็ตรหัสผ่าน');
        await check(page);
        await pressIn('รีเซ็ตรหัสผ่าน');
        await expect(dialog.locator('[translate="no"]')).toBeVisible();
        await page.keyboard.press('Escape');
        await check(page);
        await pressIn('ส่งให้แล้ว ปิดหน้าต่าง');
      } finally {
        await checkOut(admin, resident);
      }
      await page.goto(`/admin/users?q=${encodeURIComponent(account.email)}`);
      await main.getByRole('list', { name: 'ผู้ใช้' }).getByRole('button').click();
      await check(page);
      await page.keyboard.press('Escape');
      await press('เพิ่มผู้ดูแล');
      await pressIn('สร้างบัญชีผู้ดูแล');
      await check(page);
      await page.goto('/admin/users?q=nobody');
      await check(page);
    });
  }
});
