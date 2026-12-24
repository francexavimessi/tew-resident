import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import type { Dashboard } from '../packages/shared/src/schemas/dashboard.ts';
import type { AdminFloorPlan } from '../packages/shared/src/schemas/rooms.ts';
import {
  createAdmin,
  type Credentials,
  fillLogin,
  newEmail,
  openAs,
  post,
  signedInClient,
} from './support/accounts.ts';
import { publicRooms } from './support/api.ts';
import { withE2eDb } from './support/db.ts';
import { expectedDorm } from './support/seed-config.ts';
import { test } from './support/test.ts';

/**
 * The back office of the rooms (T27). Everything happens on two floors of its own, above those of
 * the seed. afterAll removes them, so the other specs find the dorm as it was.
 */
let account: Credentials;
let admin: APIRequestContext;
/** The new floor; the number after it is for a second one. */
let floorNumber: number;
let typeName: string;
const label = () => `ชั้น ${floorNumber}`;
const number = (nn: number) => `${floorNumber}${String(nn).padStart(2, '0')}`;

const read = async <T>(url: string): Promise<T> => {
  const response = await admin.get(url);
  expect(response.ok(), url).toBe(true);
  return ((await response.json()) as { data: T }).data;
};
const plan = () => read<AdminFloorPlan>('/api/admin/floor-plan');
const roomIds = async (...numbers: string[]) =>
  (await plan()).floors
    .flatMap(({ rooms }) => rooms)
    .filter((room) => numbers.includes(room.number))
    .map(({ id }) => id);

const dialog = (page: Page) => page.getByRole('dialog');
const result = (page: Page, text: string) =>
  expect(page.getByRole('main').getByRole('status').filter({ hasText: text })).toBeVisible();
const tile = (page: Page, room: string) =>
  page.getByRole('main').getByRole('button', { name: new RegExp(`^ห้อง ${room} `) });

/** The public "ว่าง X/Y" of the new floor, or null when the floor is not shown. */
async function publicCount(page: Page): Promise<string | null> {
  await page.goto('/rooms?view=plan');
  const heading = page.getByRole('heading', { name: new RegExp(`^${label()} · ว่าง`) });
  return (await heading.count()) === 0 ? null : heading.textContent();
}

const open = (page: Page, path: string) => openAs(page, account, path);

async function fillPrices(form: Locator): Promise<void> {
  await form.getByRole('combobox', { name: 'ประเภทห้อง' }).selectOption({ label: typeName });
  await form.getByRole('textbox', { name: /^ขนาดห้อง/ }).fill('24');
  await form.getByRole('textbox', { name: /^ค่าเช่าต่อเดือน/ }).fill('4,500');
  await form.getByRole('textbox', { name: /^เงินประกัน/ }).fill('9000');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  account = createAdmin('rooms');
  admin = await signedInClient(account);
  const dorm = await expectedDorm();
  floorNumber = Math.max(...dorm.floors.map((floor) => floor.number)) + 1;
  const type = dorm.config.roomTypes[0];
  if (!type) throw new Error('the seed config has no room types');
  typeName = type.name;
});

test.afterAll(async () => {
  // A booking that a failed test left open would block the removal.
  const bookings = await withE2eDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT b.id FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN floors f ON f.id = r.floor_id
       WHERE f.number = ANY($1) AND b.status = 'PENDING'`,
      [[floorNumber, floorNumber + 1]],
    );
    return rows;
  });
  for (const { id } of bookings) {
    await post(admin, `/api/admin/bookings/${id}/reject`, { reason: 'จบการทดสอบ' });
  }
  const floorIds = (await plan()).floors
    .filter((floor) => floor.number >= floorNumber)
    .map(({ id }) => id);
  if (floorIds.length > 0) await post(admin, '/api/admin/floors/remove', { floorIds });
  await admin.dispose();
});

test('the back office is for admins only, and says noindex (AC-8, AC-35)', async ({ page }) => {
  await page.goto('/admin/rooms');
  await expect(page).toHaveURL('/login?next=/admin/rooms');
  await fillLogin(page, account);
  await expect(page).toHaveURL('/admin/rooms');
  for (const path of [
    '/admin',
    '/admin/rooms',
    '/admin/rooms/types',
    '/admin/rooms/archived',
    '/admin/notifications',
    '/admin/bookings',
    '/admin/residents',
    '/admin/blocklist',
    '/admin/settings',
    '/admin/users',
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    await expect(page.locator('meta[name=robots]').first()).toHaveAttribute('content', /noindex/);
  }
  expect((await page.goto('/admin/no-such-page'))?.status()).toBe(404);
});

test('AC-30: a new floor and twelve rooms in one go show on the public plan', async ({ page }) => {
  await open(page, '/admin/rooms');
  await page.getByRole('button', { name: 'เพิ่มชั้น' }).click();
  await dialog(page)
    .getByRole('textbox', { name: /^เลขชั้น/ })
    .fill(String(floorNumber));
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await result(page, `เพิ่ม ${label()} แล้ว`);
  await expect(dialog(page)).toBeHidden();

  await page.getByRole('button', { name: `จัดการ ${label()}` }).click();
  await dialog(page).getByRole('button', { name: 'เพิ่มหลายห้อง' }).click();
  await dialog(page).getByRole('textbox', { name: 'ห้องสุดท้าย' }).fill('12');
  await expect(dialog(page).getByTestId('numbers-preview')).toContainText('12 ห้อง');
  await expect(dialog(page).getByTestId('numbers-preview')).toContainText(number(12));
  await fillPrices(dialog(page));
  await dialog(page).getByRole('button', { name: 'ตรวจสอบเลขห้อง' }).click();
  const create = dialog(page).getByRole('button', { name: 'สร้าง 12 ห้อง' });
  await expect(create).toBeInViewport({ ratio: 1 });
  await create.click();
  await result(page, `สร้างห้อง ${number(1)}–${number(12)} แล้ว 12 ห้อง`);
  await expect(tile(page, number(12))).toBeVisible();

  expect(await publicCount(page)).toBe(`${label()} · ว่าง 12/12 ห้อง`);
});

test('the generator says which numbers are taken, and creates nothing then', async ({ page }) => {
  await open(page, '/admin/rooms');
  await page.getByRole('button', { name: 'เพิ่มห้องหลายห้อง' }).click();
  await dialog(page).getByRole('combobox', { name: 'ชั้น' }).selectOption({ label: label() });
  await dialog(page).getByRole('textbox', { name: 'ห้องแรก' }).fill('12');
  await dialog(page).getByRole('textbox', { name: 'ห้องสุดท้าย' }).fill('14');
  await fillPrices(dialog(page));
  await dialog(page).getByRole('button', { name: 'ตรวจสอบเลขห้อง' }).click();
  await expect(dialog(page).getByText(`ห้อง ${number(12)} มีอยู่แล้ว`)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: /^สร้าง/ })).toHaveCount(0);
  expect(await roomIds(number(13), number(14))).toEqual([]);
});

test('AC-17, AC-18: one room is added, a number that exists is refused', async ({ page }) => {
  await open(page, '/admin/rooms');
  await page.getByRole('button', { name: `จัดการ ${label()}` }).click();
  await dialog(page).getByRole('button', { name: 'เพิ่มห้องเดียว' }).click();
  const roomNumber = dialog(page).getByRole('textbox', { name: 'เลขห้อง' });
  await roomNumber.fill(number(1));
  await fillPrices(dialog(page));
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(page).getByText('เลขห้องนี้มีอยู่แล้ว').first()).toBeVisible();
  // What was typed is still there.
  await expect(dialog(page).getByRole('textbox', { name: /^ค่าเช่า/ })).toHaveValue('4,500');

  await roomNumber.fill(number(13));
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await result(page, `เพิ่มห้อง ${number(13)} แล้ว`);
  await expect(tile(page, number(13))).toBeVisible();
});

test('AC-17: a changed price and closing for maintenance show on the public site', async ({
  page,
}) => {
  await open(page, '/admin/rooms');
  await tile(page, number(1)).click();
  await dialog(page).getByRole('button', { name: 'แก้ไขข้อมูลห้อง' }).click();
  await expect(dialog(page).getByText(/ราคาใหม่ใช้กับการจองใหม่เท่านั้น/)).toBeVisible();
  await dialog(page)
    .getByRole('textbox', { name: /^ค่าเช่า/ })
    .fill('4,750');
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await result(page, `บันทึกห้อง ${number(1)} แล้ว`);
  await expect(tile(page, number(1))).toContainText('4,750');
  await expect(tile(page, number(1))).toBeFocused();

  await page.keyboard.press('Enter');
  await dialog(page).getByRole('button', { name: 'ปิดปรับปรุง' }).click();
  await result(page, `ปิดปรับปรุงห้อง ${number(1)} แล้ว`);
  await expect(tile(page, number(1))).toContainText('ปิดปรับปรุง');

  expect(await publicCount(page)).toBe(`${label()} · ว่าง 12/13 ห้อง`);
  const publicTile = page.getByRole('link', { name: new RegExp(`^ห้อง ${number(1)} `) });
  await expect(publicTile).toContainText('ปิดปรับปรุง');
  await expect(publicTile.locator('svg').first()).toBeVisible();

  await page.goto('/admin/rooms');
  await tile(page, number(1)).click();
  await dialog(page).getByRole('button', { name: 'เปิดให้จองอีกครั้ง' }).click();
  await result(page, `เปิดให้จองห้อง ${number(1)} แล้ว`);
});

test('a floor gets another name, and an empty name is the usual one again', async ({ page }) => {
  await open(page, '/admin/rooms');
  const rename = async (from: string, to: string, saved: string) => {
    await page.getByRole('button', { name: `จัดการ ${from}` }).click();
    await dialog(page).getByRole('button', { name: 'แก้ไขชั้น' }).click();
    await expect(dialog(page).getByRole('textbox', { name: /^เลขชั้น/ })).toHaveValue(
      String(floorNumber),
    );
    await dialog(page).getByRole('textbox', { name: /^ชื่อชั้น/ }).fill(to);
    await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
    await result(page, `บันทึก ${saved} แล้ว`);
  };
  await rename(label(), 'ชั้นดาดฟ้า', 'ชั้นดาดฟ้า');
  // The rooms keep their numbers.
  await expect(tile(page, number(1))).toBeVisible();
  await page.goto('/rooms?view=plan');
  await expect(page.getByRole('heading', { name: /^ชั้นดาดฟ้า · ว่าง/ })).toBeVisible();

  await page.goto('/admin/rooms');
  await rename('ชั้นดาดฟ้า', '', label());
  expect(await publicCount(page)).toBe(`${label()} · ว่าง 13/13 ห้อง`);
});

test('AC-39: rooms are chosen by keyboard and removed together, and the public count drops', async ({
  page,
}) => {
  await open(page, '/admin/rooms');
  await page.getByRole('button', { name: 'เลือกหลายห้อง' }).click();
  for (const room of [number(11), number(12)]) {
    await page.getByRole('checkbox', { name: new RegExp(`^ห้อง ${room} `) }).focus();
    await page.keyboard.press('Space');
  }
  const bar = page.getByRole('region', { name: 'ห้องที่เลือก' });
  await expect(bar).toContainText(`เลือก 2 ห้อง: ${number(11)}, ${number(12)}`);
  await bar.getByRole('button', { name: 'ลบที่เลือก' }).click();
  await expect(dialog(page).getByRole('region', { name: 'ลบถาวร 2 ห้อง' })).toContainText('กู้คืนไม่ได้');
  await expect(dialog(page)).toBeFocused();
  await dialog(page).getByRole('button', { name: 'ลบถาวร 2 ห้อง' }).click();
  await result(page, 'ลบถาวร 2 ห้องแล้ว');
  await expect(page.getByRole('checkbox', { name: new RegExp(`^ห้อง ${number(11)} `) })).toHaveCount(
    0,
  );
  expect(await publicCount(page)).toBe(`${label()} · ว่าง 11/11 ห้อง`);
});

test('AC-39: a room with a booking cannot go; one with a history is archived and restored', async ({
  page,
}) => {
  const booking = await post<{ id: string }>(admin, '/api/admin/bookings', {
    roomNumber: number(2),
    moveInDate: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }),
    contactName: 'ผู้จอง ทดสอบ',
    contactPhone: '0812345678',
    contactEmail: newEmail('booker'),
  });

  await open(page, '/admin/rooms');
  await tile(page, number(2)).click();
  await dialog(page).getByRole('button', { name: 'ลบห้องนี้' }).click();
  await expect(dialog(page).getByRole('region', { name: 'ลบไม่ได้ 1 ห้อง' })).toContainText(
    `ห้อง ${number(2)}`,
  );
  await expect(dialog(page).getByRole('button', { name: /^ลบห้อง$/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(tile(page, number(2))).toBeFocused();

  await post(admin, `/api/admin/bookings/${booking.id}/reject`, { reason: 'ทดสอบ' });
  await tile(page, number(2)).click();
  await dialog(page).getByRole('button', { name: 'ลบห้องนี้' }).click();
  await expect(dialog(page).getByRole('region', { name: 'ย้ายไปที่เก็บ 1 ห้อง' })).toContainText(
    'กู้คืนได้',
  );
  await dialog(page).getByRole('button', { name: 'ย้ายไปที่เก็บ 1 ห้อง' }).click();
  await result(page, 'ย้ายไปที่เก็บ 1 ห้องแล้ว');
  await expect(tile(page, number(2))).toHaveCount(0);
  expect((await page.request.get(`/api/public/rooms/${number(2)}`)).status()).toBe(404);

  await page.getByRole('link', { name: 'ที่เก็บห้อง' }).click();
  await page.getByRole('button', { name: `กู้คืน ห้อง ${number(2)}` }).click();
  await dialog(page).getByRole('button', { name: 'กู้คืน' }).click();
  await result(page, `กู้คืนห้อง ${number(2)} แล้ว`);
  expect(await publicCount(page)).toBe(`${label()} · ว่าง 11/11 ห้อง`);
});

test('an archived floor comes back with one of its rooms, or alone', async ({ page }) => {
  const second = floorNumber + 1;
  const floor = await post<{ id: string }>(admin, '/api/admin/floors', { number: second });
  const catalog = await read<{ id: string; name: string }[]>('/api/admin/room-types');
  const room = {
    floorId: floor.id,
    roomTypeId: catalog.find(({ name }) => name === typeName)?.id,
    number: `${second}01`,
    sizeSqm: 24,
    rentSatang: 450_000,
    depositSatang: 900_000,
    tagIds: [],
    amenityIds: [],
    tourUrl: null,
    note: null,
  };
  await post(admin, '/api/admin/rooms', room);
  const booking = await post<{ id: string }>(admin, '/api/admin/bookings', {
    roomNumber: room.number,
    moveInDate: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }),
    contactName: 'ผู้จอง ทดสอบ',
    contactPhone: '0812345678',
    contactEmail: newEmail('booker'),
  });
  await post(admin, `/api/admin/bookings/${booking.id}/reject`, { reason: 'ทดสอบ' });

  await open(page, '/admin/rooms');
  await page.getByRole('button', { name: `จัดการ ชั้น ${second}` }).click();
  await dialog(page).getByRole('button', { name: 'ลบชั้นและห้องในชั้นนี้' }).click();
  await dialog(page)
    .getByRole('button', { name: `ย้ายไปที่เก็บ ชั้น ${second} กับ 1 ห้อง` })
    .click();
  await result(page, `ย้ายไปที่เก็บ ชั้น ${second} กับ 1 ห้องแล้ว`);

  await page.goto('/admin/rooms/archived');
  await page.getByRole('button', { name: `กู้คืน ห้อง ${room.number}` }).click();
  await expect(dialog(page)).toContainText(`ชั้น ${second} จะกลับมาด้วย`);
  await dialog(page).getByRole('button', { name: 'กู้คืน' }).click();
  await result(page, `กู้คืนห้อง ${room.number} แล้ว`);
  await expect(page.getByRole('button', { name: `กู้คืน ชั้น ${second}` })).toHaveCount(0);
  await page.goto('/admin/rooms');
  await expect(tile(page, room.number)).toBeVisible();
});

test('AC-25: the dashboard shows the numbers of the API', async ({ page }) => {
  await open(page, '/admin');
  const { rooms, occupancyPercent, pendingBookings, floors } =
    await read<Dashboard>('/api/admin/dashboard');
  const cards: Record<string, string | number> = {
    ห้องทั้งหมด: rooms.total,
    ว่าง: rooms.byStatus.AVAILABLE,
    ติดจอง: rooms.byStatus.RESERVED,
    ไม่ว่าง: rooms.byStatus.OCCUPIED,
    ปิดปรับปรุง: rooms.byStatus.MAINTENANCE,
    อัตราการเข้าพัก: `${occupancyPercent}%`,
    // With the link below.
    การจองรออนุมัติ: `${pendingBookings}ดูการจอง`,
  };
  for (const [name, value] of Object.entries(cards)) {
    await expect(page.getByRole('group', { name, exact: true })).toHaveText(`${name}${value}`);
  }
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(floors.length + 1);
  await page.getByRole('link', { name: 'ดูการจอง' }).click();
  await expect(page).toHaveURL('/admin/bookings?status=PENDING');
  await expect(page.getByRole('link', { name: 'รออนุมัติ' })).toHaveAttribute('aria-current', 'page');
});

test('AC-32: the bell counts, opens and marks read, and never leads to a missing page', async ({
  page,
}) => {
  const insert = (title: string, link: string) =>
    withE2eDb((db) =>
      db.query(
        // The event counts as sent: the dispatcher leaves it alone.
        `WITH event AS (
           INSERT INTO outbox_events (type, entity, processed_at)
           VALUES ('MAIL_CAP_REACHED', 'mail', now()) RETURNING id, type
         )
         INSERT INTO notifications (recipient_user_id, event_id, type, title, link_path)
         SELECT users.id, event.id, event.type, $2, $3 FROM event, users WHERE users.email = $1`,
        [account.email, title, link],
      ),
    );
  await withE2eDb((db) =>
    db.query(
      `DELETE FROM notifications WHERE recipient_user_id = (SELECT id FROM users WHERE email = $1)`,
      [account.email],
    ),
  );
  await insert('ทดสอบไปหน้าห้อง', '/admin/rooms');
  await insert('ทดสอบหน้าที่ไม่มี', '/admin/no-such-page');
  await open(page, '/admin');
  const bell = page.getByRole('banner').getByRole('button', { name: /^การแจ้งเตือน/ });
  await expect(bell).toHaveAccessibleName('การแจ้งเตือน ยังไม่อ่าน 2 รายการ');
  await bell.click();
  const panel = page.getByRole('region', { name: 'การแจ้งเตือนล่าสุด' });
  await panel.getByRole('button', { name: /ทดสอบหน้าที่ไม่มี/ }).click();
  await expect(panel.getByText(/ยังเปิดจากที่นี่ไม่ได้/)).toBeVisible();
  await expect(bell).toHaveAccessibleName('การแจ้งเตือน ยังไม่อ่าน 1 รายการ');
  await panel.getByRole('link', { name: /ทดสอบไปหน้าห้อง/ }).click();
  await expect(page).toHaveURL('/admin/rooms');
  await expect(bell).toHaveAccessibleName('การแจ้งเตือน');

  // Coming back to the tab asks at once.
  await insert('ทดสอบระหว่างเปิดหน้า', '/admin/rooms');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(bell).toHaveAccessibleName('การแจ้งเตือน ยังไม่อ่าน 1 รายการ');
  await page.goto('/admin/notifications');
  await page.getByRole('main').getByRole('button', { name: 'อ่านทั้งหมดแล้ว' }).click();
  await expect(bell).toHaveAccessibleName('การแจ้งเตือน');
  await expect(page.getByRole('main').getByText('ใหม่', { exact: true })).toHaveCount(0);
});

test('AC-32: older notifications are on a second page', async ({ page }) => {
  await withE2eDb((db) =>
    db.query(
      // 21 on pages of 20; the last one is the oldest.
      `WITH me AS (SELECT id FROM users WHERE email = $1),
       gone AS (DELETE FROM notifications WHERE recipient_user_id = (SELECT id FROM me)),
       event AS (
         INSERT INTO outbox_events (type, entity, processed_at)
         SELECT 'MAIL_CAP_REACHED', 'mail', now() FROM generate_series(1, 21) RETURNING id, type
       ),
       numbered AS (SELECT id, type, row_number() OVER () AS n FROM event)
       INSERT INTO notifications (recipient_user_id, event_id, type, title, link_path, created_at)
       SELECT me.id, numbered.id, numbered.type, 'รายการที่ ' || n || ' จบ', '/admin/rooms',
              now() - n * interval '1 minute'
       FROM numbered, me`,
      [account.email],
    ),
  );
  await open(page, '/admin/notifications');
  const main = page.getByRole('main');
  await expect(main.getByText('หน้า 1 จาก 2')).toBeVisible();
  await expect(main.getByText('รายการที่ 1 จบ')).toBeVisible();
  await expect(main.getByText('รายการที่ 21 จบ')).toHaveCount(0);
  await main.getByRole('link', { name: 'เก่ากว่า' }).click();
  await expect(page).toHaveURL('/admin/notifications?page=2');
  await expect(main.getByText('รายการที่ 21 จบ')).toBeVisible();
  await expect(main.getByText('รายการที่ 20 จบ')).toHaveCount(0);
  await main.getByRole('link', { name: 'ใหม่กว่า' }).click();
  await expect(main.getByText('หน้า 1 จาก 2')).toBeVisible();
});

test('works on a phone: the menu, a room and the choice of rooms', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/admin');
  await page.getByRole('button', { name: 'เมนู', exact: true }).click();
  await dialog(page).getByRole('link', { name: 'ห้อง', exact: true }).click();
  await expect(page).toHaveURL('/admin/rooms');
  await expect(dialog(page)).toBeHidden();
  await tile(page, number(3)).click();
  await expect(dialog(page).getByRole('heading', { name: `ห้อง ${number(3)}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'เลือกหลายห้อง' }).click();
  await page
    .locator('main label')
    .filter({ hasText: number(3) })
    .click();
  await expect(page.getByRole('region', { name: 'ห้องที่เลือก' })).toContainText('เลือก 1 ห้อง');
});

test('the public pages load no code of the back office', async ({ page, request }) => {
  const scripts: string[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.js')) scripts.push(response.url());
  });
  await page.goto('/rooms?view=plan');
  await page.waitForLoadState('networkidle');
  expect(scripts.length).toBeGreaterThan(0);
  for (const url of scripts) {
    expect(await (await request.get(url)).text(), url).not.toContain('/api/admin/');
  }
  // Nothing of it is in the data of the public API either.
  expect(JSON.stringify(await publicRooms(request))).not.toContain('tenantName');
});
